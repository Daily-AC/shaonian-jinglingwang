import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { audio } from '../engine/audio.ts';
import { FlashModal } from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';
import '../styles/wave56-2013.css';

export type ClientChangelogSectionKind = 'added' | 'fixed' | 'improved';

export interface ClientChangelogSection {
  kind: ClientChangelogSectionKind;
  label: string;
  items: string[];
}

export interface ClientChangelogRelease {
  version: string;
  date: string;
  title: string;
  intro?: string;
  summary: string[];
  sections: ClientChangelogSection[];
}

interface ChangelogApiResponse {
  ok: boolean;
  latestVersion: string | null;
  releases: ClientChangelogRelease[];
}

export const SEEN_RELEASE_STORAGE_KEY = 'snjlw_seen_release_v1';

export function readSeenReleaseVersion(): string | null {
  try {
    return window.localStorage.getItem(SEEN_RELEASE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function markSeenReleaseVersion(version: string): void {
  try {
    window.localStorage.setItem(SEEN_RELEASE_STORAGE_KEY, version);
  } catch {
    // ignore storage limits
  }
}

export interface UpdatesModalProps {
  viewport?: HTMLElement | null;
  onClose: () => void;
  onOpenFeedback?: () => void;
  onSeenVersion?: (version: string) => void;
}

const SECTION_STYLE: Record<
  ClientChangelogSectionKind,
  { bg: string; border: string; text: string }
> = {
  added: { bg: '#D1FAE5', border: '#16A34A', text: '#0B3D1F' },
  fixed: { bg: '#FFEDD5', border: '#EA580C', text: '#7C2D12' },
  improved: { bg: '#DBEAFE', border: '#2563EB', text: '#1E3A8A' },
};

export const UpdatesModal: React.FC<UpdatesModalProps> = ({
  onClose,
  onOpenFeedback,
  onSeenVersion,
  viewport,
}) => {
  const [releases, setReleases] = useState<ClientChangelogRelease[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const onSeenVersionRef = useRef(onSeenVersion);
  onSeenVersionRef.current = onSeenVersion;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    fetch('/api/changelog', { credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as ChangelogApiResponse;
      })
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data.releases) ? data.releases : [];
        setReleases(list);
        if (list.length > 0) {
          setSelectedVersion((prev) => (list.some((r) => r.version === prev) ? prev : list[0].version));
          markSeenReleaseVersion(list[0].version);
          onSeenVersionRef.current?.(list[0].version);
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setErrorMsg('网络有点慢，暂时没拉到更新公告，可以稍后重试或打开网页版查看。');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const active = releases.find((r) => r.version === selectedVersion) ?? releases[0] ?? null;
  const webHref = active ? `/updates#${encodeURIComponent(active.version)}` : '/updates';

  const modal = (
    <FlashModal
      title="更新公告"
      width={616}
      height={452}
      shellStyle={viewport
        ? { width: 'min(100%, 690px)', height: '100%', maxHeight: 768, maxWidth: '100%' }
        : undefined}
      onClose={onClose}
      bodyStyle={{
        padding: viewport ? '6px 9px' : '10px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        overflow: 'hidden',
      }}
      footer={
        <div
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <a
            href={webHref}
            aria-label="打开网页版完整公告"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => audio.playSfx('click')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 12.5,
              fontWeight: 800,
              color: '#FFE599',
              textDecoration: 'underline',
              textUnderlineOffset: 3,
            }}
          >
            <HandPaintedIcon name="exportScroll" size={14} />
            <span>{viewport ? '网页版' : '打开网页版完整公告'}</span>
          </a>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {onOpenFeedback && (
              <button
                type="button"
                className="flash-btn-secondary"
                aria-label="意见信箱"
                onClick={() => {
                  audio.playSfx('click');
                  onOpenFeedback();
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12.5,
                  padding: viewport ? '7px 8px' : '5px 12px',
                }}
              >
                <HandPaintedIcon name="mailbox" size={14} />
                <span>{viewport ? '反馈' : '意见信箱'}</span>
              </button>
            )}
            <button
              type="button"
              className="flash-btn-primary"
              onClick={() => {
                audio.playSfx('click');
                onClose();
              }}
              style={{ fontSize: 13, padding: viewport ? '7px 12px' : '5px 18px' }}
            >
              知道啦
            </button>
          </div>
        </div>
      }
    >
      {viewport && releases.length > 0 && (
        <select
          className="w56-upd-picker"
          aria-label="更新版本列表"
          value={selectedVersion}
          onChange={(event) => {
            audio.playSfx('click');
            setSelectedVersion(event.currentTarget.value);
          }}
        >
          {releases.map((release, index) => (
            <option key={release.version} value={release.version}>
              {release.version} · {release.date}{index === 0 ? ' · 最新' : ''}
            </option>
          ))}
        </select>
      )}
      {!viewport && releases.length > 0 && (
        <div
          role="tablist"
          aria-label="更新版本列表"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
            flexShrink: 0,
            maxHeight: 105,
            overflowY: 'auto',
          }}
        >
          {releases.map((rel, idx) => {
            const isSelected = active?.version === rel.version;
            return (
              <button
                key={rel.version}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={isSelected ? 'sn-tab active' : 'sn-tab'}
                onClick={() => {
                  audio.playSfx('click');
                  setSelectedVersion(rel.version);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12.5,
                  padding: '4px 11px',
                }}
              >
                <span>{rel.version}</span>
                {idx === 0 && (
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 900,
                      padding: '0 5px',
                      borderRadius: 999,
                      background: isSelected ? '#B45309' : '#F59E0B',
                      color: '#FFFBEB',
                      lineHeight: 1.5,
                    }}
                  >
                    最新
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Main warm parchment 2013 magazine bulletin sheet */}
      <div
        key={active?.version}
        className={viewport ? 'w56-upd-sheet w56-upd-sheet--reading' : 'w56-upd-sheet'}
        tabIndex={0}
      >
        {loading ? (
          <div
            role="status"
            aria-live="polite"
            style={{
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              color: '#7B4E2D',
              fontSize: 14,
              fontWeight: 800,
            }}
          >
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: '50%',
                background: 'linear-gradient(180deg, #8B4A1E 0%, #522309 100%)',
                border: '1.8px solid #2A1608',
                boxShadow: 'inset 0 1px 0 rgba(255, 226, 150, 0.45)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <InlineSpinner size={20} tone="gold" />
            </span>
            <span>正在翻开趣丸岛公告板…</span>
          </div>
        ) : errorMsg ? (
          <div
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              textAlign: 'center',
              color: '#7A3516',
              fontSize: 13.5,
              fontWeight: 700,
            }}
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={() => {
                audio.playSfx('click');
                setReloadTick((t) => t + 1);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, padding: '4px 12px' }}
            >
              <HandPaintedIcon name="refresh" size={14} />
              <span>重新加载</span>
            </button>
          </div>
        ) : !active ? (
          <div
            style={{
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#7B4E2D',
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            暂时还没有更新记录哦。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            <div className="w56-upd-titlebar">
              <div>
                <div className="w56-upd-headline">{active.title}</div>
                {active.intro && (
                  <p style={{
                    margin: '5px 0 0', fontSize: viewport ? 15 : 13,
                    color: '#4B2814', lineHeight: 1.5, fontWeight: 700,
                  }}>
                    {active.intro}
                  </p>
                )}
              </div>
              {!viewport && (
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 900,
                    color: '#FFF9DF',
                    background: '#53200A',
                    border: '1.5px solid #1E0B03',
                    borderRadius: 999,
                    padding: '2px 10px',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {active.version} · {active.date}
                </span>
              )}
            </div>

            {active.sections.map((sec) => {
              const palette = SECTION_STYLE[sec.kind] ?? SECTION_STYLE.improved;
              const iconName = sec.kind === 'fixed' ? 'gear' : 'sparkle';
              return (
                <div key={`${active.version}-${sec.kind}-${sec.label}`}>
                  <div style={{ marginBottom: 5 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: viewport ? 13 : 11.5,
                        fontWeight: 900,
                        padding: '2px 10px',
                        borderRadius: 999,
                        background: palette.bg,
                        border: `1.5px solid ${palette.border}`,
                        color: palette.text,
                      }}
                    >
                      <HandPaintedIcon name={iconName} size={12} />
                      <span>{sec.label}</span>
                    </span>
                  </div>
                  <ul
                    style={{
                      margin: 0,
                      paddingLeft: 19,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      fontSize: viewport ? 15 : 13.4,
                      lineHeight: 1.55,
                      fontWeight: 700,
                      color: '#2B1306',
                    }}
                  >
                    {sec.items.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </FlashModal>
  );

  return viewport ? createPortal(<div className="w56-upd-reader">{modal}</div>, viewport) : modal;
};
