import React, { useEffect, useRef, useState } from 'react';
import { FEEDBACK_MAX_IMAGES, FEEDBACK_MAX_IMAGE_BYTES, type FeedbackCategory } from '../../shared/protocol.ts';
import { isApiError, submitFeedbackApi } from '../engine/api.ts';
import { audio } from '../engine/audio.ts';
import { getRecentClientErrors } from '../engine/telemetry.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { V2EmptyState, V2GameButton, V2ModalFrame, V2TabsBar } from '../v2/kit/V2SurfaceKit.tsx';
import '../styles/adventure-panels.css';

interface AttachedImage {
  id: string;
  dataUrl: string;
  name: string;
  sizeBytes: number;
}

export interface FeedbackDraftSnapshot {
  category: FeedbackCategory;
  message: string;
  images: AttachedImage[];
  contactAccount?: string;
}

export function parseArchaeologyAccount(raw: string): { quwanId: string | null; nickname: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { quwanId: null, nickname: null };
  const idMatch = /(?:^|[^\d])(\d{6,10})(?:$|[^\d])/.exec(trimmed);
  const quwanId = idMatch?.[1] ?? null;
  let rest = quwanId ? trimmed.replace(quwanId, ' ') : trimmed;
  rest = rest
    .replace(/趣丸号|通行证|账号|昵称/g, ' ')
    .replace(/[()（）【】[\]：:·/|,，]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const nickname = rest.length > 0 ? rest.slice(0, 24) : null;
  return { quwanId, nickname };
}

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
  draft: React.RefObject<FeedbackDraftSnapshot | null>;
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
  { id: 'archaeology', label: '考古素材投稿' },
];

const ARCHAEOLOGY_SCOPE_NOTE =
  '仅收原版《少年精灵王》考据资料（原版截图、立绘、技能表、地图/贴吧考据链接等），暂不收原创魔改精灵。';
const ARCHAEOLOGY_PLACEHOLDER =
  '例如：原版精灵/馆主名称（如木目子、邦加拉帝）+ 截图说明或贴吧/资料来源链接…';
const DEFAULT_PLACEHOLDER = '写下你遇到的问题，或最想玩的新内容…';

const SOFT_CHAR_LIMIT = 500;
const MAX_CHAR_LIMIT = 1000;

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  draft,
  onClose,
  currentMapId,
  mapName,
  tutorialStep,
  quwanId,
  nickname,
  onSubmitted,
}) => {
  const savedFeedbackDraft = draft.current;
  const [category, setCategory] = useState<FeedbackCategory>(() => savedFeedbackDraft?.category ?? 'suggestion');
  const [message, setMessage] = useState<string>(() => savedFeedbackDraft?.message ?? '');
  const [images, setImages] = useState<AttachedImage[]>(() => savedFeedbackDraft?.images ?? []);
  const [contactAccount, setContactAccount] = useState<string>(() => savedFeedbackDraft?.contactAccount ?? '');
  const [restoredDraft] = useState<boolean>(() =>
    Boolean(
      savedFeedbackDraft &&
        (savedFeedbackDraft.message.trim() ||
          savedFeedbackDraft.images.length > 0 ||
          savedFeedbackDraft.contactAccount?.trim()),
    ),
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
    if (message.trim().length > 0 || images.length > 0 || contactAccount.trim().length > 0) {
      draft.current = { category, message, images, contactAccount };
    } else {
      draft.current = null;
    }
  }, [category, message, images, contactAccount, submitted, draft]);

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
  const isArchaeology = category === 'archaeology';
  const hasDraft = !submitted && (trimmedLength > 0 || images.length > 0 || contactAccount.trim().length > 0);
  const canSubmit =
    !submitting && !processingImg && cooldownSec <= 0 && (trimmedLength >= 2 || images.length > 0);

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
          names?.[i] || (blob instanceof File && blob.name ? blob.name : `截图_${currentCount + i + 1}.png`);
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

    const screenSize = typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : undefined;
    const guestAccount = !quwanId && isArchaeology ? parseArchaeologyAccount(contactAccount) : null;
    const effectiveQuwanId = quwanId ?? guestAccount?.quwanId ?? null;
    const effectiveNickname = nickname ?? guestAccount?.nickname ?? null;
    const fallbackImageMessage = isArchaeology ? '（附图考古投稿）' : '（附图反馈）';

    try {
      await submitFeedbackApi({
        category,
        message: trimmed || fallbackImageMessage,
        mapId: currentMapId ?? null,
        tutorialStep: typeof tutorialStep === 'number' ? tutorialStep : null,
        viewport: screenSize ?? null,
        nickname: effectiveNickname,
        quwanId: effectiveQuwanId,
        recentErrors: getRecentClientErrors(),
        images: images.map((im) => ({ dataUrl: im.dataUrl, name: im.name })),
      });
      draft.current = null;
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
    draft.current = null;
    setMessage('');
    setImages([]);
    setContactAccount('');
    imagesRef.current = [];
    setNotice(null);
  };

  return (
    <div
      onClickCapture={(e) => {
        if (hasDraft && e.target instanceof Element && e.target.matches('[data-v2-modal="feedback"]')) {
          e.stopPropagation();
        }
      }}
    >
      <V2ModalFrame
        modalId="feedback"
        heading="趣丸岛意见信箱"
        width={796}
        height={submitted ? 395 : 540}
        onClose={() => {
          if (!submitting) onClose();
        }}
      >
        {submitted ? (
          <V2EmptyState
            heading="收到啦！谢谢你帮趣丸岛变得更好！"
            icon="./assets/v2/overworld/mini_mail.png"
            hint="岛主收好你的明信片啦，会认真读完每一条想法。"
            action={<V2GameButton onClick={onClose}>继续冒险</V2GameButton>}
          />
        ) : (
          <form
            className="isle-stack isle-postcard"
            data-category={category}
            aria-busy={submitting}
            onPaste={handlePasteImages}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onSubmit={(e) => {
              e.preventDefault();
              void submitFeedback();
            }}
          >
            <V2TabsBar
              label="信件主题"
              tabs={CATEGORY_OPTIONS}
              value={category}
              onChange={(id) => {
                if (submitting) return;
                audio.playSfx('click');
                setCategory(id);
                setNotice(null);
              }}
            />
            <div className="isle-stack isle-sheet">
              <div className="isle-row">
                <strong>致趣丸岛岛主</strong>
                <small>
                  {restoredDraft && hasDraft && '已恢复草稿 · '}
                  {nickname || quwanId} {mapName}
                </small>
              </div>
              {isArchaeology && (
                <div className="isle-arch-guide" data-archaeology-guide="true">
                  <p className="isle-arch-rule">{ARCHAEOLOGY_SCOPE_NOTE}</p>
                  {quwanId ? (
                    <p className="isle-arch-account" data-account-state="signed-in">
                      发奖账号已自动带入：
                      <strong>{nickname ? `${nickname}（趣丸号 ${quwanId}）` : `趣丸号 ${quwanId}`}</strong>
                      ，方便核对发放考据奖励。
                    </p>
                  ) : (
                    <label className="isle-arch-account-field" data-account-state="guest">
                      <span>发奖账号（选填）</span>
                      <input
                        type="text"
                        className="isle-field"
                        value={contactAccount}
                        maxLength={40}
                        disabled={submitting}
                        aria-label="发奖趣丸号或昵称"
                        placeholder="未登录可填趣丸号或昵称，方便发放考据奖励（留空也可投递）"
                        onChange={(e) => {
                          setContactAccount(e.target.value);
                          if (notice) setNotice(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape' || e.key === 'Tab') {
                            return;
                          }
                          e.stopPropagation();
                        }}
                      />
                    </label>
                  )}
                </div>
              )}
              <div className="isle-writing">
                <img
                  src={assetUrl('./assets/v2/overworld/mini_feedback.png')}
                  alt=""
                  onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                />
                <textarea
                  data-v2-autofocus="true"
                  value={message}
                  maxLength={MAX_CHAR_LIMIT}
                  disabled={submitting}
                  placeholder={isArchaeology ? ARCHAEOLOGY_PLACEHOLDER : DEFAULT_PLACEHOLDER}
                  aria-label="信件内容"
                  onChange={(e) => {
                    setMessage(e.target.value);
                    if (notice) setNotice(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' || e.key === 'Tab') {
                      return;
                    }
                    e.stopPropagation();
                    if (
                      !e.nativeEvent.isComposing &&
                      (e.metaKey || e.ctrlKey) &&
                      e.key === 'Enter' &&
                      canSubmit
                    ) {
                      e.preventDefault();
                      void submitFeedback();
                    }
                  }}
                />
              </div>
              <div className="isle-row">
                <V2GameButton
                  tone="wood"
                  className="isle-compact"
                  disabled={submitting || processingImg || images.length >= FEEDBACK_MAX_IMAGES}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {processingImg ? '整理截图中…' : `添加截图 (${images.length}/${FEEDBACK_MAX_IMAGES})`}
                </V2GameButton>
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
                {images.length > 0 ? (
                  <div className="isle-row" aria-label="已添加的截图">
                    {images.map((img, idx) => (
                      <button
                        key={img.id}
                        className="isle-thumb"
                        type="button"
                        disabled={submitting}
                        aria-label={`移除截图 ${idx + 1}`}
                        onClick={() => {
                          audio.playSfx('click');
                          setImages((prev) => {
                            const next = prev.filter((item) => item.id !== img.id);
                            imagesRef.current = next;
                            return next;
                          });
                          if (notice) setNotice(null);
                        }}
                      >
                        <img src={img.dataUrl} alt={`截图 ${idx + 1} (${img.name})`} />
                        <b>×</b>
                      </button>
                    ))}
                  </div>
                ) : (
                  <small>{trimmedLength === 1 ? '再写 1 个字或添加截图' : '也可以粘贴或拖入截图'}</small>
                )}
                <small>
                  {charCount} / {displayLimit}
                </small>
              </div>
            </div>
            {(notice || cooldownSec > 0) && (
              <strong className="isle-alert" role="alert">
                {cooldownSec > 0 ? `信鸽刚飞走，请等待 ${cooldownSec} 秒再投递。` : notice}
              </strong>
            )}
            <div className="isle-actions">
              {hasDraft && (
                <V2GameButton tone="wood" disabled={submitting || processingImg} onClick={handleClearDraft}>
                  清空草稿
                </V2GameButton>
              )}
              <V2GameButton tone="wood" disabled={submitting} onClick={onClose}>
                {hasDraft ? '先存草稿' : '先不寄了'}
              </V2GameButton>
              <V2GameButton type="submit" disabled={!canSubmit}>
                {submitting ? '正在投递明信片…' : cooldownSec > 0 ? `请稍候 (${cooldownSec}s)` : '投递信件'}
              </V2GameButton>
            </div>
            {dragActive && <strong className="isle-drop">松开即可放入截图！</strong>}
          </form>
        )}
      </V2ModalFrame>
    </div>
  );
};
