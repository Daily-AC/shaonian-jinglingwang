import React, { useEffect, useRef, useState } from 'react';
import {
  FEEDBACK_MAX_IMAGES,
  FEEDBACK_MAX_IMAGE_BYTES,
  type FeedbackCategory,
} from '../../shared/protocol.ts';
import { isApiError, submitFeedbackApi } from '../engine/api.ts';
import { audio } from '../engine/audio.ts';
import { getRecentClientErrors } from '../engine/telemetry.ts';
import { FlashModal } from './FlashChrome.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';

interface AttachedImage {
  id: string;
  dataUrl: string;
  name: string;
  sizeBytes: number;
}

interface FeedbackDraftSnapshot {
  category: FeedbackCategory;
  message: string;
  images: AttachedImage[];
}

// Module-level draft retention so accidental Esc / close never wipes unsent text or screenshots
let savedFeedbackDraft: FeedbackDraftSnapshot | null = null;

const MAX_IMAGE_EDGE_PX = 1280;
const ACCEPTED_IMAGE_MIME = /^image\/(png|jpe?g|webp)$/i;

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return dataUrl.length;
  const b64 = dataUrl.slice(comma + 1);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('invalid_data_url'));
    };
    reader.onerror = () => reject(new Error('read_failed'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error('empty_image_dimensions'));
      }
    };
    img.onerror = () => reject(new Error('img_decode_failed'));
    img.src = src;
  });
}

function normalizeImageFilename(rawName: string, transcodedToJpeg: boolean): string {
  const base = rawName.trim().slice(0, 64) || 'screenshot.jpg';
  if (!transcodedToJpeg) return base;
  if (/\.(png|webp|jpe?g)$/i.test(base)) {
    return base.replace(/\.(png|webp|jpe?g)$/i, '.jpg');
  }
  return `${base.slice(0, 60)}.jpg`;
}

async function compressFeedbackImage(file: Blob, rawName: string): Promise<AttachedImage> {
  const mime = (file.type || '').toLowerCase();
  if (mime && !ACCEPTED_IMAGE_MIME.test(mime)) {
    throw new Error('仅支持 PNG、JPG、WebP 格式的截图哦。');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('单张原图超过 15MB 啦，换一张小一点的吧。');
  }

  const rawDataUrl = await readBlobAsDataUrl(file);
  if (!/^data:image\/(png|jpe?g|webp);base64,/i.test(rawDataUrl)) {
    throw new Error('仅支持 PNG、JPG、WebP 格式的截图哦。');
  }

  // Strictly decode image before accepting so broken/corrupt payloads are rejected immediately (FB-4)
  let img: HTMLImageElement;
  try {
    img = await loadImageElement(rawDataUrl);
  } catch {
    throw new Error('这张图片文件已损坏或无法识别，请换一张有效截图哦。');
  }

  const rawBytes = estimateDataUrlBytes(rawDataUrl);
  let finalDataUrl = rawDataUrl;
  let finalBytes = rawBytes;
  let transcodedToJpeg = false;

  const maxDim = Math.max(img.naturalWidth, img.naturalHeight);
  const shouldResize = maxDim > MAX_IMAGE_EDGE_PX || rawBytes > 260 * 1024;
  if (shouldResize) {
    const scale = maxDim > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / maxDim : 1;
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      for (const q of [0.82, 0.72, 0.6, 0.48]) {
        const candidate = canvas.toDataURL('image/jpeg', q);
        const cBytes = estimateDataUrlBytes(candidate);
        if (cBytes < finalBytes || finalBytes > FEEDBACK_MAX_IMAGE_BYTES) {
          finalDataUrl = candidate;
          finalBytes = cBytes;
          transcodedToJpeg = true;
        }
        if (cBytes <= 320 * 1024) break;
      }
    }
  }

  if (finalBytes > FEEDBACK_MAX_IMAGE_BYTES) {
    throw new Error('这张截图压缩后还是太大啦，请裁小一点再试试哦。');
  }
  if (!/^data:image\/(png|jpe?g|webp);base64,/i.test(finalDataUrl)) {
    throw new Error('仅支持 PNG、JPG、WebP 格式的截图哦。');
  }

  return {
    id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    dataUrl: finalDataUrl,
    name: normalizeImageFilename(rawName, transcodedToJpeg),
    sizeBytes: finalBytes,
  };
}

export interface FeedbackModalProps {
  onClose: () => void;
  currentMapId?: string;
  mapName?: string;
  tutorialStep?: number;
  quwanId?: string;
  nickname?: string;
  onSubmitted?: () => void;
}

interface CategoryOption {
  id: FeedbackCategory;
  label: string;
}

const CATEGORY_OPTIONS: readonly CategoryOption[] = [
  { id: 'ui', label: '画面遮挡' },
  { id: 'bug', label: '遇到问题' },
  { id: 'suggestion', label: '玩法建议' },
  { id: 'praise', label: '夸夸岛主' },
];

const SOFT_CHAR_LIMIT = 500;
const MAX_CHAR_LIMIT = 1000;

const CategoryChipIcon: React.FC<{ id: FeedbackCategory; active: boolean }> = ({ id, active }) => {
  const fill = active ? '#FFFDF2' : '#F4C96A';
  if (id === 'ui') {
    return (
      <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
        <rect x="2.5" y="4" width="15" height="12" rx="2" fill={fill} stroke="#1B0904" strokeWidth="2" />
        <rect x="5" y="7" width="5.5" height="4.5" rx="1" fill="#3BA7F0" stroke="#1B0904" strokeWidth="1.4" />
        <rect x="9.5" y="9" width="5.5" height="4.5" rx="1" fill="#FFD34F" stroke="#1B0904" strokeWidth="1.4" />
      </svg>
    );
  }
  if (id === 'bug') {
    return (
      <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
        <polygon
          points="10,2.5 18,16.5 2,16.5"
          fill={active ? '#FFF4CC' : '#FF7A66'}
          stroke="#1B0904"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <line x1="10" y1="7.8" x2="10" y2="11.6" stroke="#1B0904" strokeWidth="2.1" strokeLinecap="round" />
        <circle cx="10" cy="14.1" r="1.2" fill="#1B0904" />
      </svg>
    );
  }
  if (id === 'suggestion') {
    return (
      <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
        <path
          d="M10 2.5C6.8 2.5 4.5 4.8 4.5 7.8C4.5 9.8 5.6 11.4 7 12.5V14.5H13V12.5C14.4 11.4 15.5 9.8 15.5 7.8C15.5 4.8 13.2 2.5 10 2.5Z"
          fill={active ? '#FFF9C4' : '#FFD34F'}
          stroke="#1B0904"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <line x1="7.5" y1="17" x2="12.5" y2="17" stroke="#1B0904" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path
        d="M10 16.8C10 16.8 3 12 3 7.3C3 5 4.8 3.2 7 3.2C8.4 3.2 9.4 4 10 5C10.6 4 11.6 3.2 13 3.2C15.2 3.2 17 5 17 7.3C17 12 10 16.8 10 16.8Z"
        fill="#FF5C85"
        stroke="#1B0904"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="7" cy="6.8" r="1.3" fill="#FFD6E2" />
    </svg>
  );
};

const PostcardStampSvg: React.FC<{ size?: number; sealed?: boolean }> = ({
  size = 42,
  sealed = false,
}) => (
  <svg width={size} height={size} viewBox="0 0 56 56" aria-hidden="true" style={{ flexShrink: 0 }}>
    <rect
      x="5"
      y="10"
      width="46"
      height="36"
      rx="5"
      fill="#FFF8E2"
      stroke="#1B0904"
      strokeWidth="3"
    />
    <path
      d="M7 13L28 31L49 13"
      fill="#FCE29C"
      stroke="#1B0904"
      strokeWidth="2.8"
      strokeLinejoin="round"
    />
    <path
      d="M7 43L21 29M49 43L35 29"
      stroke="#8A4B14"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
    {sealed ? (
      <>
        <circle cx="28" cy="30" r="11" fill="#FFD34F" stroke="#1B0904" strokeWidth="2.6" />
        <path
          d="M23.2 30.2L26.8 33.6L33.4 26.6"
          fill="none"
          stroke="#1B0904"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ) : (
      <circle cx="28" cy="29" r="8.5" fill="#D9361F" stroke="#1B0904" strokeWidth="2.2" />
    )}
    {!sealed && (
      <polygon
        points="28,23.5 29.6,27.2 33.6,27.6 30.6,30.2 31.5,34 28,32 24.5,34 25.4,30.2 22.4,27.6 26.4,27.2"
        fill="#FFE873"
      />
    )}
  </svg>
);

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  onClose,
  currentMapId,
  mapName,
  tutorialStep,
  quwanId,
  nickname,
  onSubmitted,
}) => {
  const [category, setCategory] = useState<FeedbackCategory>(
    () => savedFeedbackDraft?.category ?? 'suggestion',
  );
  const [message, setMessage] = useState<string>(() => savedFeedbackDraft?.message ?? '');
  const [images, setImages] = useState<AttachedImage[]>(() => savedFeedbackDraft?.images ?? []);
  const [restoredDraft] = useState<boolean>(() =>
    Boolean(savedFeedbackDraft && (savedFeedbackDraft.message.trim() || savedFeedbackDraft.images.length > 0)),
  );
  const [processingImg, setProcessingImg] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(0);

  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const processingLockRef = useRef(false);
  const imagesRef = useRef<AttachedImage[]>(images);
  imagesRef.current = images;

  // Keep draft snapshot synced while editing; cleared immediately on submit or explicit discard (FB-1)
  useEffect(() => {
    if (submitted) return;
    if (message.trim().length > 0 || images.length > 0) {
      savedFeedbackDraft = { category, message, images };
    } else {
      savedFeedbackDraft = null;
    }
  }, [category, message, images, submitted]);

  // Live 429 rate-limit countdown (FB-8)
  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setTimeout(() => {
      setCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [cooldownSec]);

  const trimmedLength = message.trim().length;
  const charCount = message.length;
  const displayLimit = charCount > SOFT_CHAR_LIMIT ? MAX_CHAR_LIMIT : SOFT_CHAR_LIMIT;
  const hasDraft = !submitted && (trimmedLength > 0 || images.length > 0);
  const canSubmit =
    !submitting &&
    !processingImg &&
    cooldownSec <= 0 &&
    (trimmedLength >= 2 || images.length > 0);

  const addImageFiles = async (
    incoming: Blob[],
    names?: string[],
  ): Promise<{ addedCount: number; hadError: boolean }> => {
    if (incoming.length === 0 || submitting) {
      return { addedCount: 0, hadError: false };
    }
    // Concurrency guard prevents parallel paste/drop race conditions (FB-5)
    if (processingLockRef.current) {
      setNotice('上一批截图还在整理中，请稍等一秒再放入哦。');
      return { addedCount: 0, hadError: true };
    }

    const currentCount = imagesRef.current.length;
    const room = FEEDBACK_MAX_IMAGES - currentCount;
    if (room <= 0) {
      setNotice(`最多附带 ${FEEDBACK_MAX_IMAGES} 张截图哦，可以先点 × 删掉一张。`);
      return { addedCount: 0, hadError: true };
    }

    const picked = incoming.slice(0, room);
    const clippedCount = incoming.length - picked.length;
    processingLockRef.current = true;
    setProcessingImg(true);
    setNotice(null);

    const added: AttachedImage[] = [];
    let firstErr: string | null = null;
    try {
      for (let i = 0; i < picked.length; i++) {
        const blob = picked[i];
        const fname =
          names?.[i] ||
          (blob instanceof File && blob.name ? blob.name : `截图_${currentCount + i + 1}.png`);
        try {
          const compressed = await compressFeedbackImage(blob, fname);
          added.push(compressed);
        } catch (err) {
          if (!firstErr) {
            firstErr = err instanceof Error ? err.message : '读取截图失败，请重试一次哦。';
          }
        }
      }

      if (added.length > 0) {
        setImages((prev) => {
          const next = [...prev, ...added].slice(0, FEEDBACK_MAX_IMAGES);
          imagesRef.current = next;
          return next;
        });
      }
      if (firstErr) {
        setNotice(firstErr);
        return { addedCount: added.length, hadError: true };
      }
      if (clippedCount > 0) {
        setNotice(`最多附带 ${FEEDBACK_MAX_IMAGES} 张截图，已自动放入前 ${added.length} 张。`);
        return { addedCount: added.length, hadError: true };
      }
      return { addedCount: added.length, hadError: false };
    } finally {
      processingLockRef.current = false;
      setProcessingImg(false);
    }
  };

  const handlePasteImages = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;
    const blobs: Blob[] = [];
    const names: string[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item && item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          blobs.push(file);
          names.push(file.name || `粘贴截图_${i + 1}.png`);
        }
      }
    }
    if (blobs.length > 0) {
      e.preventDefault();
      void addImageFiles(blobs, names);
    }
  };

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const imageFiles: File[] = [];
    let skippedNonImage = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f) continue;
      if (f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name)) {
        imageFiles.push(f);
      } else {
        skippedNonImage += 1;
      }
    }
    if (imageFiles.length === 0) {
      setNotice('请拖入 PNG、JPG 或 WebP 格式的截图哦。');
      return;
    }
    void addImageFiles(
      imageFiles,
      imageFiles.map((f) => f.name),
    ).then((res) => {
      // Never clobber an explicit decode/size/limit error with the non-image hint (FB-5)
      if (skippedNonImage > 0 && !res.hadError) {
        setNotice('已跳过非图片文件，只保留了有效截图哦。');
      }
    });
  };

  const submitFeedback = async () => {
    if (submitting || processingImg || cooldownSec > 0) return;

    const trimmed = message.trim();
    if (trimmed.length < 2 && images.length === 0) {
      setNotice('至少写 2 个字，或粘贴/拖入一张截图才能投递哦。');
      return;
    }
    if (trimmed.length > MAX_CHAR_LIMIT) {
      setNotice('信件字数有点多啦，请精简到 1000 字以内哦。');
      return;
    }

    setSubmitting(true);
    setNotice(null);

    const screenSize =
      typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : undefined;

    try {
      await submitFeedbackApi({
        category,
        message: trimmed || '（附图反馈）',
        mapId: currentMapId ?? null,
        tutorialStep: typeof tutorialStep === 'number' ? tutorialStep : null,
        viewport: screenSize ?? null,
        nickname: nickname ?? null,
        quwanId: quwanId ?? null,
        recentErrors: getRecentClientErrors(),
        images: images.map((im) => ({ dataUrl: im.dataUrl, name: im.name })),
      });
      savedFeedbackDraft = null;
      audio.playSfx('coin');
      setSubmitted(true);
      onSubmitted?.();
    } catch (err) {
      audio.playSfx('errorBuzz');
      if (isApiError(err) && err.status === 429) {
        const waitSec =
          typeof err.retryAfterSec === 'number' && Number.isFinite(err.retryAfterSec) && err.retryAfterSec > 0
            ? Math.ceil(err.retryAfterSec)
            : 15;
        setCooldownSec(waitSec);
        setNotice(`信鸽刚飞走不久，请等待 ${waitSec} 秒后再投递下一封哦。`);
      } else if (isApiError(err) && err.status === 413) {
        setNotice('附带的截图总大小太大啦，少放一张再试试哦。');
      } else if (isApiError(err) && err.status === 400) {
        setNotice(err.message || '信件内容没填完整，请检查后再试一次哦。');
      } else {
        setNotice('信鸽暂时没连上趣丸岛，请稍后再试一次哦。');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearDraft = () => {
    audio.playSfx('click');
    savedFeedbackDraft = null;
    setMessage('');
    setImages([]);
    imagesRef.current = [];
    setNotice(null);
  };

  return (
    <FlashModal
      variant="crimson"
      title="趣丸岛意见信箱"
      width={560}
      closeOnBackdrop={!submitting && !hasDraft}
      closeOnEsc={!submitting}
      locked={submitting}
      onClose={onClose}
      bodyStyle={{
        padding: '12px 16px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {submitted ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            padding: '28px 18px 22px',
            gap: 14,
            background: 'linear-gradient(180deg, #FFFBF0 0%, #FBEAC2 100%)',
            border: '2.5px solid #2A0C02',
            borderRadius: 8,
            boxShadow: 'inset 0 0 0 2px #F2BD49, 0 4px 0 rgba(20,5,1,0.55)',
          }}
        >
          <PostcardStampSvg size={68} sealed />
          <div
            style={{
              fontSize: 19,
              fontWeight: 900,
              color: '#2A1205',
              lineHeight: 1.4,
            }}
          >
            收到啦！谢谢你帮趣丸岛变得更好！
          </div>
          <div
            style={{
              fontSize: 13.5,
              fontWeight: 700,
              color: '#633410',
              lineHeight: 1.6,
              maxWidth: 380,
            }}
          >
            岛主已经盖戳收好你的航空明信片啦，我们会认真看每一条想法。快回去继续和精灵伙伴冒险吧！
          </div>
          <div style={{ marginTop: 4 }}>
            <button
              type="button"
              data-autofocus="true"
              className="sn-btn-slant"
              onClick={onClose}
              style={{
                fontSize: 15,
                minHeight: 40,
                padding: '7px 36px',
              }}
            >
              继续冒险
            </button>
          </div>
        </div>
      ) : (
        <form
          onPaste={handlePasteImages}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onSubmit={(e) => {
            e.preventDefault();
            void submitFeedback();
          }}
          style={{
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '12px 14px 13px',
            borderRadius: 8,
            background: 'linear-gradient(180deg, #FFFBF0 0%, #F9E5B6 100%)',
            border: '2.5px solid #1E0802',
            boxShadow: 'inset 0 0 0 2px #F4C860, 0 4px 0 rgba(16, 4, 1, 0.55)',
          }}
        >
          {/* Classic 2013 Airmail Red-Gold Top Stripe */}
          <div
            aria-hidden="true"
            style={{
              height: 5,
              margin: '-12px -14px 2px',
              borderRadius: '5px 5px 0 0',
              background:
                'repeating-linear-gradient(125deg, #D9361F 0 14px, #FFF8E2 14px 22px, #2563EB 22px 36px, #FFF8E2 36px 44px)',
              borderBottom: '1.5px solid #4D2407',
            }}
          />

          {dragActive && (
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 2,
                zIndex: 10,
                borderRadius: 6,
                background: 'rgba(255, 246, 210, 0.94)',
                border: '2.5px solid #D97706',
                boxShadow: 'inset 0 0 20px rgba(217, 119, 6, 0.24)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                color: '#4D2407',
                fontSize: 16,
                fontWeight: 900,
                pointerEvents: 'none',
              }}
            >
              <span>松开即可放入截图！</span>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: '#8A4B14' }}>
                支持 PNG / JPG / WebP，最多 {FEEDBACK_MAX_IMAGES} 张
              </span>
            </div>
          )}

          {submitting && (
            <div
              role="status"
              aria-live="polite"
              aria-label="正在寄出明信片"
              style={{
                position: 'absolute',
                inset: 2,
                zIndex: 12,
                borderRadius: 6,
                background: 'rgba(42, 14, 5, 0.84)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 16,
              }}
            >
              <div className="fux-lazy-card">
                <div className="fux-lazy-orb">
                  <InlineSpinner size={24} tone="gold" />
                </div>
                <div className="fux-lazy-copy">
                  <div className="fux-lazy-title">正在寄出明信片</div>
                  <div className="fux-lazy-sub">
                    {images.length > 0
                      ? `正在附带 ${images.length} 张截图，请稍候…`
                      : '信鸽正在起飞，马上就好哦…'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Postcard header banner */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '7px 11px',
              background: 'linear-gradient(180deg, #4B1908 0%, #2D0C04 100%)',
              border: '2px solid #1E0802',
              borderRadius: 6,
              boxShadow: 'inset 0 1px 0 rgba(255, 232, 160, 0.3)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <PostcardStampSvg size={38} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <span
                  style={{
                    fontSize: 14,
                    fontWeight: 900,
                    color: '#FFE68A',
                    lineHeight: 1.25,
                    textShadow: '0 1.5px 0 #1A0602',
                  }}
                >
                  给趣丸岛岛主寄一封明信片
                </span>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#F5D8A8',
                    lineHeight: 1.25,
                  }}
                >
                  {mapName ? `当前场景：${mapName}` : '选个主题，写下你的想法吧'}
                  {restoredDraft ? ' · 已恢复未寄出的草稿' : ''}
                </span>
              </div>
            </div>
            {(nickname || quwanId) && (
              <div
                className="tabular"
                style={{
                  flexShrink: 0,
                  padding: '3px 9px',
                  background: 'linear-gradient(180deg, #FFF3B4 0%, #F2B438 100%)',
                  border: '1.8px solid #1E0802',
                  borderRadius: 5,
                  fontSize: 12,
                  fontWeight: 900,
                  color: '#2A0D03',
                  whiteSpace: 'nowrap',
                }}
              >
                {nickname || `趣丸号 ${quwanId}`}
              </div>
            )}
          </div>

          {/* 4 tactile category chips */}
          <div
            role="radiogroup"
            aria-label="信件主题"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: 8,
            }}
          >
            {CATEGORY_OPTIONS.map((opt) => {
              const active = category === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={submitting}
                  onClick={() => {
                    audio.playSfx('click');
                    setCategory(opt.id);
                    if (notice) setNotice(null);
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 5,
                    minHeight: 38,
                    padding: '6px 8px',
                    borderRadius: 6,
                    fontSize: 13,
                    fontWeight: 900,
                    whiteSpace: 'nowrap',
                    color: active ? '#2A1205' : '#4D2407',
                    background: active
                      ? 'linear-gradient(180deg, #FFE47A 0%, #F9B81E 56%, #E38E12 100%)'
                      : 'linear-gradient(180deg, #FFFDF5 0%, #FCE8B6 100%)',
                    border: active ? '2.2px solid #1B0904' : '2px solid #8A4B14',
                    boxShadow: active
                      ? 'inset 0 1.5px 0 rgba(255,255,255,0.9), 0 2.5px 0 #1B0904'
                      : 'inset 0 1px 0 rgba(255,255,255,0.85), 0 2px 0 rgba(77,36,7,0.32)',
                    transform: active ? 'translateY(-1px)' : 'none',
                    cursor: submitting ? 'not-allowed' : 'pointer',
                    transition: 'transform 90ms ease, filter 90ms ease',
                  }}
                >
                  <CategoryChipIcon id={opt.id} active={active} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Spacious postcard textarea */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              padding: '10px 12px 8px',
              background: '#FFFDF6',
              border: '2px solid #6E3810',
              borderRadius: 6,
              boxShadow: 'inset 0 2px 5px rgba(77,36,7,0.14)',
            }}
          >
            <textarea
              data-autofocus="true"
              value={message}
              maxLength={MAX_CHAR_LIMIT}
              disabled={submitting}
              placeholder="告诉我们哪里玩着不顺手，或者你最想玩的新内容…（可直接 Ctrl/⌘+V 粘贴或拖入截图）"
              aria-label="信件内容"
              onChange={(e) => {
                setMessage(e.target.value);
                if (notice) setNotice(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  return;
                }
                e.stopPropagation();
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmit) {
                  e.preventDefault();
                  void submitFeedback();
                }
              }}
              style={{
                width: '100%',
                minHeight: images.length > 0 ? 86 : 110,
                border: 'none',
                outline: 'none',
                resize: 'none',
                background: 'transparent',
                color: '#2A1205',
                caretColor: '#C85E08',
                fontSize: 14,
                fontWeight: 600,
                lineHeight: 1.55,
                padding: 0,
              }}
            />

            {/* Attached screenshot thumbnails (max 3) with generous 24x24px delete targets (FB-7) */}
            {images.length > 0 && (
              <div
                aria-label="已添加的截图"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                  paddingTop: 6,
                }}
              >
                {images.map((img, idx) => (
                  <div
                    key={img.id}
                    style={{
                      position: 'relative',
                      width: 82,
                      height: 52,
                      borderRadius: 6,
                      border: '2px solid #4D2407',
                      background: '#F5E4B8',
                      boxShadow: '0 2px 0 rgba(77,36,7,0.35)',
                    }}
                  >
                    <img
                      src={img.dataUrl}
                      alt={`截图 ${idx + 1} (${img.name})`}
                      draggable={false}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        borderRadius: 4,
                        display: 'block',
                      }}
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      aria-label={`移除截图 ${idx + 1}`}
                      title="移除这张截图"
                      onClick={() => {
                        audio.playSfx('click');
                        setImages((prev) => {
                          const next = prev.filter((item) => item.id !== img.id);
                          imagesRef.current = next;
                          return next;
                        });
                        if (notice) setNotice(null);
                      }}
                      style={{
                        position: 'absolute',
                        top: -8,
                        right: -8,
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        border: '2px solid #1B0904',
                        background: 'linear-gradient(180deg, #EF4444 0%, #B91C1C 100%)',
                        color: '#FFFDF5',
                        fontSize: 14,
                        fontWeight: 900,
                        lineHeight: 1,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: 0,
                        boxShadow: '0 2px 4px rgba(20, 5, 1, 0.45)',
                        cursor: submitting ? 'not-allowed' : 'pointer',
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                paddingTop: 7,
                borderTop: '1px solid rgba(110, 62, 22, 0.28)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const fl = e.target.files;
                    if (fl && fl.length > 0) {
                      const arr = Array.from(fl);
                      void addImageFiles(
                        arr,
                        arr.map((f) => f.name),
                      );
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={submitting || processingImg || images.length >= FEEDBACK_MAX_IMAGES}
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '3.5px 10px',
                    borderRadius: 5,
                    background:
                      images.length >= FEEDBACK_MAX_IMAGES
                        ? '#EFE2C2'
                        : 'linear-gradient(180deg, #FFF7DB 0%, #FCE09B 100%)',
                    border: '1.8px solid #8A4B14',
                    color: images.length >= FEEDBACK_MAX_IMAGES ? '#8C6B43' : '#3B1805',
                    fontSize: 12,
                    fontWeight: 900,
                    cursor: images.length >= FEEDBACK_MAX_IMAGES ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {processingImg ? (
                    <InlineSpinner size={13} tone="ink" />
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 20 20" aria-hidden="true">
                      <rect x="2.5" y="4" width="15" height="12" rx="2" fill="#FFFDF5" stroke="#4D2407" strokeWidth="2" />
                      <circle cx="7.2" cy="8.2" r="1.4" fill="#F59E0B" />
                      <path
                        d="M4.5 14L8.5 10L11.5 12.8L13.8 10.6L16 14Z"
                        fill="#34D399"
                        stroke="#4D2407"
                        strokeWidth="1.2"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                  <span>
                    {processingImg
                      ? '整理截图中…'
                      : `添加截图 (${images.length}/${FEEDBACK_MAX_IMAGES})`}
                  </span>
                </button>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: trimmedLength === 1 && images.length === 0 ? '#B45309' : '#633410',
                    lineHeight: 1.25,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {trimmedLength === 1 && images.length === 0
                    ? '再写 1 个字或附带截图就能投递啦'
                    : '支持粘贴 / 拖入 · 自动附带场景'}
                </span>
              </div>
              <span
                className="tabular"
                style={{
                  fontSize: 12.5,
                  fontWeight: 900,
                  color: charCount > 900 ? '#B42318' : '#633410',
                  flexShrink: 0,
                }}
              >
                {charCount} / {displayLimit}
              </span>
            </div>
          </div>

          {notice && (
            <div
              role="alert"
              style={{
                padding: '7px 11px',
                borderRadius: 6,
                background: '#FFE4DC',
                border: '2px solid #941410',
                color: '#6B0F0B',
                fontSize: 13,
                fontWeight: 800,
                lineHeight: 1.4,
              }}
            >
              {cooldownSec > 0
                ? `信鸽刚飞走不久，请等待 ${cooldownSec} 秒后再投递下一封哦。`
                : notice}
            </div>
          )}

          {/* Action footer row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginTop: 2,
            }}
          >
            <div>
              {hasDraft && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleClearDraft}
                  style={{
                    padding: '4px 8px',
                    borderRadius: 5,
                    border: '1.5px solid rgba(110, 62, 22, 0.35)',
                    background: 'rgba(255, 252, 240, 0.7)',
                    color: '#7A3E12',
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: submitting ? 'not-allowed' : 'pointer',
                  }}
                >
                  清空草稿
                </button>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                className="sn-btn-slant sn-btn-slant--bronze"
                disabled={submitting}
                onClick={onClose}
                style={{
                  fontSize: 14,
                  minHeight: 36,
                  padding: '5px 20px',
                }}
              >
                {hasDraft ? '先存草稿' : '先不寄了'}
              </button>
              <button
                type="submit"
                className="sn-btn-slant"
                disabled={!canSubmit}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  fontSize: 15,
                  minHeight: 38,
                  padding: '6px 28px',
                }}
              >
                {submitting ? (
                  <>
                    <InlineSpinner size={15} tone="ink" />
                    <span>正在投递明信片…</span>
                  </>
                ) : cooldownSec > 0 ? (
                  <span>请稍候 ({cooldownSec}s)</span>
                ) : (
                  '投递信件'
                )}
              </button>
            </div>
          </div>
        </form>
      )}
    </FlashModal>
  );
};
