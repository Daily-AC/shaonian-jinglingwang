import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { audio } from '../engine/audio.ts';
import { V2EmptyState, V2GameButton, V2ModalFrame } from '../v2/kit/V2SurfaceKit.tsx';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import '../styles/adventure-panels.css';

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
    <V2ModalFrame
      modalId="updates"
      heading="更新公告"
      width={viewport ? 724 : 960}
      height={viewport ? 740 : 562}
      onClose={onClose}
    >
      <div className="isle-stack isle-news" data-reader={Boolean(viewport)}>
        {viewport && releases.length > 0 && (
          <select
            className="isle-field"
            aria-label="更新版本列表"
            value={selectedVersion}
            onChange={(event) => {
              audio.playSfx('click');
              setSelectedVersion(event.currentTarget.value);
            }}
          >
            {releases.map((release, i) => (
              <option key={release.version} value={release.version}>
                {release.version}
                {i === 0 && ' · 最新'}
              </option>
            ))}
          </select>
        )}
        {loading || errorMsg || !active ? (
          <V2EmptyState
            icon="./assets/v2/overworld/mini_news.png"
            heading={loading ? '正在翻开公告板…' : errorMsg || '暂时还没有更新记录哦。'}
            action={
              errorMsg && <V2GameButton onClick={() => setReloadTick((t) => t + 1)}>重新加载</V2GameButton>
            }
          />
        ) : (
          <div className={viewport ? 'isle-stack' : 'isle-split'}>
            {!viewport && (
              <div role="tablist" aria-label="更新版本列表" className="isle-list" aria-orientation="vertical">
                {releases.map((release, i) => (
                  <button
                    key={release.version}
                    type="button"
                    role="tab"
                    className="isle-tile"
                    data-chosen={active.version === release.version}
                    aria-selected={active.version === release.version}
                    onClick={() => {
                      audio.playSfx('click');
                      setSelectedVersion(release.version);
                    }}
                  >
                    <strong>
                      {release.version}
                      {i === 0 && ' · 最新'}
                    </strong>
                    <small>{release.date}</small>
                  </button>
                ))}
              </div>
            )}
            <article className="isle-sheet isle-scroll" tabIndex={0} key={active.version}>
              <img
                className="isle-stamp"
                src={assetUrl('./assets/v2/overworld/mini_news.png')}
                alt=""
                onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              />
              <h3>{active.title}</h3>
              {viewport && <small>{active.date}</small>}
              {active.intro && <p>{active.intro}</p>}
              {active.sections.map((section) => (
                <details key={section.kind + section.label}>
                  <summary>
                    {section.label} · {section.items.length} 项
                  </summary>
                  <ul>
                    {section.items.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </details>
              ))}
            </article>
          </div>
        )}
        <div className="isle-actions">
          <a
            href={webHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="打开网页版完整公告"
            onClick={() => audio.playSfx('click')}
          >
            {viewport ? '网页版' : '打开网页版完整公告'}
          </a>
          {onOpenFeedback && (
            <V2GameButton tone="wood" aria-label="意见信箱" onClick={onOpenFeedback}>
              {viewport ? '反馈' : '意见信箱'}
            </V2GameButton>
          )}
          <V2GameButton onClick={onClose}>知道啦</V2GameButton>
        </div>
      </div>
    </V2ModalFrame>
  );
  return viewport ? createPortal(modal, viewport) : modal;
};
