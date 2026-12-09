import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AuthUser, SaveSlotSummary, SaveSlotsTuple } from '../../shared/protocol.ts';
import type { MapId, SaveSlot } from '../data/types.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import { MAPS } from '../data/world.ts';
import { isApiError, loginAccount, registerAccount } from '../engine/api.ts';
import { trackEvent } from '../engine/telemetry.ts';
import { audio } from '../engine/audio.ts';
import { getDisplaySpeciesId } from '../engine/core.ts';
import type { LegacySaveCandidate, SaveStore } from '../engine/save.ts';
import { assetUrl } from '../utils/assetUrl.ts';
import { resolveHeroCostumeSprite } from './FlashChrome.tsx';
import { J92Button, J92PokeOrb, J92StageShell } from '../ui/j92/index.tsx';
import '../styles/char-select-ghibli.css';

export interface LoginScreenProps {
  authUser: AuthUser | null;
  authLoading?: boolean;
  initialMode?: 'login' | 'register';
  serverSlots: SaveSlotsTuple;
  cachedStore: SaveStore;
  legacySaves: LegacySaveCandidate[];
  onAuthSuccess: (user: AuthUser, slots: SaveSlotsTuple) => void;
  onLogout: () => Promise<void> | void;
  onSelectSlot: (slotIndex: 0 | 1 | 2) => Promise<void> | void;
  onCreateNew: (slotIndex: 0 | 1 | 2, quwanId: string) => void;
  onDeleteSlot: (slotIndex: 0 | 1 | 2) => Promise<void> | void;
  onImportLegacySlot?: (
    targetSlotIndex: 0 | 1 | 2,
    legacySave: SaveSlot,
  ) => Promise<{ ok: boolean; message: string }>;
  onBack: () => void;
}

const REMEMBERED_ID_KEY = 'snjlw_remembered_account';
const USERNAME_RE = /^[a-zA-Z0-9_\u4e00-\u9fa5-]{3,24}$/;

function readRememberedIdentifier(): string {
  try {
    return window.localStorage.getItem(REMEMBERED_ID_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeRememberedIdentifier(val: string | null): void {
  try {
    if (val) {
      window.localStorage.setItem(REMEMBERED_ID_KEY, val);
    } else {
      window.localStorage.removeItem(REMEMBERED_ID_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

const LoginYellowStar: React.FC<{ filled: boolean; size?: number }> = ({ filled, size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" style={{ flexShrink: 0 }}>
    <polygon
      points="9,1.3 11.4,6.2 16.8,7 12.9,10.8 13.8,16.2 9,13.6 4.2,16.2 5.1,10.8 1.2,7 6.6,6.2"
      fill={filled ? '#FFE14D' : '#3C1D13'}
      stroke="#1B0904"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
  </svg>
);

const LoginGreenCheckbox: React.FC<{
  checked: boolean;
  label: string;
  onToggle: () => void;
}> = ({ checked, label, onToggle }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    onClick={onToggle}
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      fontSize: 13,
      fontWeight: 800,
      color: '#FFE8B0',
      cursor: 'pointer',
    }}
  >
    <span
      style={{
        width: 19,
        height: 19,
        borderRadius: 4,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: checked
          ? 'linear-gradient(180deg, #8EEB34 0%, #3EA60A 100%)'
          : '#1D0905',
        border: '2.5px solid #1B0904',
        boxShadow: checked
          ? 'inset 0 1.5px 0 #EAFFCA, 0 1.5px 0 #1B0904'
          : 'inset 0 1.5px 3px rgba(0,0,0,0.6), 0 0 0 1px #8F5416',
      }}
    >
      {checked && (
        <svg width={12} height={12} viewBox="0 0 14 14" aria-hidden="true">
          <path
            d="M2.5 7.4L5.6 10.6L11.8 3.6"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
    <span>{label}</span>
  </button>
);

const LoginSpriteThumb: React.FC<{
  speciesId: string;
  isShiny?: boolean;
  alt: string;
  size: number;
}> = ({ speciesId, isShiny = false, alt, size }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const fallback = failedKey === activeKey;
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny && !fallback));
  const filter = getSpriteShinyFilter(speciesId, isShiny, fallback);

  return (
    <img
      key={`${activeKey}:${fallback ? 'fb' : 'raw'}`}
      src={src}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      onError={() => {
        if (isShiny && !fallback) setFailedKey(activeKey);
      }}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        display: 'block',
        filter: filter || undefined,
      }}
    />
  );
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback to hidden textarea when clipboard API is unavailable
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const CopyIconSvg: React.FC<{ size?: number }> = ({ size = 12 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
    <rect x="5.2" y="5.2" width="8.6" height="8.6" rx="1.8" stroke="currentColor" strokeWidth="1.8" />
    <path
      d="M10.8 5.2V3.6C10.8 2.7 10.1 2 9.2 2H3.6C2.7 2 2 2.7 2 3.6V9.2C2 10.1 2.7 10.8 3.6 10.8H5.2"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

const MapPinIconSvg: React.FC<{ size?: number }> = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path
      d="M8 1.5C5.1 1.5 2.8 3.8 2.8 6.6C2.8 10.4 8 14.7 8 14.7C8 14.7 13.2 10.4 13.2 6.6C13.2 3.8 10.9 1.5 8 1.5Z"
      fill="#399E12"
      stroke="#164405"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <circle cx="8" cy="6.4" r="2" fill="#FFFDF2" stroke="#164405" strokeWidth="1.2" />
  </svg>
);

const PearlIconSvg: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true" style={{ flexShrink: 0 }}>
    <circle cx="9" cy="9" r="7.2" fill="#FFE6A3" stroke="#1E0B03" strokeWidth="1.6" />
    <circle cx="9" cy="9" r="5.1" fill="#FFF7DF" />
    <ellipse cx="6.8" cy="6.4" rx="2.3" ry="1.4" fill="#FFFFFF" transform="rotate(-24 6.8 6.4)" />
    <circle cx="11.2" cy="11.4" r="1.4" fill="#F2B84B" opacity="0.6" />
  </svg>
);

const CompassArrowSvg: React.FC<{ size?: number }> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
    <circle cx="10" cy="10" r="8.2" fill="#FFFDF2" stroke="#1E0B03" strokeWidth="1.8" />
    <path d="M8.2 6.2L13.8 10L8.2 13.8V6.2Z" fill="#C94024" stroke="#1E0B03" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
);

const MiniBallMarkSvg: React.FC = () => (
  <svg width={22} height={22} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ opacity: 0.36 }}>
    <circle cx="12" cy="12" r="9.5" stroke="#6E3E16" strokeWidth="1.8" />
    <path d="M2.5 12H8.5L10 14H14L15.5 12H21.5" stroke="#6E3E16" strokeWidth="1.6" strokeLinejoin="round" />
    <polygon points="12,9.4 14.4,13.6 9.6,13.6" fill="#8A4F18" />
  </svg>
);

export const LoginScreen: React.FC<LoginScreenProps> = ({
  authUser,
  authLoading = false,
  initialMode = 'login',
  serverSlots,
  cachedStore,
  legacySaves,
  onAuthSuccess,
  onLogout,
  onSelectSlot,
  onCreateNew,
  onDeleteSlot,
  onImportLegacySlot,
  onBack,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [identifier, setIdentifier] = useState<string>(() => readRememberedIdentifier());
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [rememberId, setRememberId] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [busySlotIdx, setBusySlotIdx] = useState<0 | 1 | 2 | null>(null);
  const [migrating, setMigrating] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState<0 | 1 | 2 | null>(null);
  const [copiedQuwan, setCopiedQuwan] = useState<boolean>(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setErrorMsg(null);
  }, [initialMode]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const defaultIdx: 0 | 1 | 2 = useMemo(() => {
    if (cachedStore.lastSlotIndex !== null && serverSlots[cachedStore.lastSlotIndex]) {
      return cachedStore.lastSlotIndex;
    }
    const firstUsed = serverSlots.findIndex(Boolean);
    return (firstUsed >= 0 ? firstUsed : 0) as 0 | 1 | 2;
  }, [cachedStore.lastSlotIndex, serverSlots]);

  const [selectedIdx, setSelectedIdx] = useState<0 | 1 | 2>(defaultIdx);
  const slotsSig = `${authUser?.id ?? 'anon'}:${serverSlots
    .map((s) => (s ? `${s.slotIndex}:${s.version}:${s.playerName}` : 'empty'))
    .join('|')}`;
  const prevSlotsSigRef = useRef<string>(slotsSig);

  useEffect(() => {
    if (prevSlotsSigRef.current === slotsSig) return;
    prevSlotsSigRef.current = slotsSig;
    if (!serverSlots[selectedIdx]) {
      const preferred =
        cachedStore.lastSlotIndex !== null && serverSlots[cachedStore.lastSlotIndex]
          ? cachedStore.lastSlotIndex
          : serverSlots.findIndex(Boolean);
      if (preferred >= 0) {
        setSelectedIdx(preferred as 0 | 1 | 2);
      }
    }
  }, [slotsSig, serverSlots, cachedStore.lastSlotIndex, selectedIdx]);

  useEffect(() => {
    if (!inlineNotice) return;
    const t = window.setTimeout(() => setInlineNotice(null), 3200);
    return () => window.clearTimeout(t);
  }, [inlineNotice]);

  const handleCopyQuwanId = async () => {
    if (!authUser) return;
    const ok = await copyTextToClipboard(authUser.quwanId);
    if (ok) {
      audio.playSfx('coin');
      setCopiedQuwan(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedQuwan(false);
        copyTimerRef.current = null;
      }, 1800);
    } else {
      audio.playSfx('errorBuzz');
    }
  };

  const hasEmptyServerSlot = serverSlots.some((s) => s === null);
  const showLegacyMigration = Boolean(
    authUser && onImportLegacySlot && legacySaves.length > 0 && hasEmptyServerSlot,
  );

  const handleAuthSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setInlineNotice(null);

    const trimmedId = identifier.trim();
    if (mode === 'login') {
      if (!trimmedId) {
        setErrorMsg('请输入账号名或 8 位趣丸号');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('登录密码不能少于 6 位字符');
        return;
      }
      setSubmitting(true);
      try {
        const res = await loginAccount({ identifier: trimmedId, password });
        audio.playSfx('coin');
        trackEvent('login_ok');
        writeRememberedIdentifier(rememberId ? res.user.username : null);
        setPassword('');
        setConfirmPassword('');
        onAuthSuccess(res.user, res.slots);
      } catch (err) {
        audio.playSfx('errorBuzz');
        setErrorMsg(isApiError(err) ? err.message : '登录失败，请稍后重试');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Register mode
    if (!USERNAME_RE.test(trimmedId)) {
      setErrorMsg('账号请填 3~24 个字（支持中文、字母、数字）');
      return;
    }
    if (password.length < 6 || password.length > 128) {
      setErrorMsg('密码至少需要 6 位哦');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('两次输入的密码不一致，请确认后再试');
      return;
    }

    setSubmitting(true);
    try {
      const res = await registerAccount({ username: trimmedId, password });
      audio.playSfx('badge');
      trackEvent('register_ok');
      writeRememberedIdentifier(res.user.username);
      setPassword('');
      setConfirmPassword('');
      setInlineNotice(`注册成功！你的专属趣丸号为 ${res.user.quwanId}`);
      onAuthSuccess(res.user, res.slots);
    } catch (err) {
      audio.playSfx('errorBuzz');
      setErrorMsg(isApiError(err) ? err.message : '注册失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEnterSlot = async (idx: 0 | 1 | 2) => {
    if (busySlotIdx !== null) return;
    setErrorMsg(null);
    setBusySlotIdx(idx);
    try {
      await onSelectSlot(idx);
    } catch (err) {
      audio.playSfx('errorBuzz');
      setErrorMsg(isApiError(err) ? err.message : '读取角色失败，请重试');
    } finally {
      setBusySlotIdx(null);
    }
  };

  const handleDeleteConfirm = async (idx: 0 | 1 | 2) => {
    if (busySlotIdx !== null) return;
    setErrorMsg(null);
    setBusySlotIdx(idx);
    try {
      await onDeleteSlot(idx);
      setConfirmDeleteIdx(null);
    } catch (err) {
      audio.playSfx('errorBuzz');
      setErrorMsg(isApiError(err) ? err.message : '删除角色失败');
    } finally {
      setBusySlotIdx(null);
    }
  };

  const handleMigrateLegacy = async () => {
    if (!onImportLegacySlot || migrating || legacySaves.length === 0) return;
    const emptyIdx = (!serverSlots[selectedIdx]
      ? selectedIdx
      : serverSlots.findIndex((s) => s === null)) as 0 | 1 | 2 | -1;
    if (emptyIdx < 0) return;
    const candidate = legacySaves[0];
    if (!candidate) return;

    setMigrating(true);
    setErrorMsg(null);
    try {
      const res = await onImportLegacySlot(emptyIdx as 0 | 1 | 2, candidate.save);
      if (res.ok) {
        audio.playSfx('badge');
        setInlineNotice(res.message);
        setSelectedIdx(emptyIdx as 0 | 1 | 2);
      } else {
        audio.playSfx('errorBuzz');
        setErrorMsg(res.message);
      }
    } finally {
      setMigrating(false);
    }
  };

  const activeSlotSummary: SaveSlotSummary | null = serverSlots[selectedIdx] ?? null;
  const activeSlotCached: SaveSlot | null = cachedStore.slots[selectedIdx] ?? null;
  const activeSlotBusy = busySlotIdx === selectedIdx;

  // ==================== Logged-In Character Select: Sunny Ghibli Adventurer's Terrace ====================
  if (!authLoading && authUser) {
    const filledCount = serverSlots.filter(Boolean).length;
    const hasTopStrip = Boolean(showLegacyMigration && legacySaves[0]) || Boolean(errorMsg) || Boolean(inlineNotice);

    const activeLead = activeSlotCached
      ? (activeSlotCached.party.find((p) => p.uid === activeSlotCached.followUid) ?? activeSlotCached.party[0] ?? null)
      : null;
    const activeLeadDisplayId = activeLead
      ? getDisplaySpeciesId(activeLead)
      : activeSlotSummary?.starterId ?? null;
    const activeHeroSprite = activeSlotSummary
      ? assetUrl(
          resolveHeroCostumeSprite(
            activeSlotCached?.gender === 'F' ? 'girl' : 'boy',
            activeSlotCached?.equippedCostumeId,
          ),
        )
      : null;
    const activeMapName = activeSlotSummary
      ? (MAPS[activeSlotSummary.mapId as MapId]?.name ?? activeSlotSummary.mapId)
      : '';
    const activeParty = activeSlotCached?.party.slice(0, 6) ?? [];
    const activeStarterSpecies = activeSlotSummary ? getSpecies(activeSlotSummary.starterId) : null;
    const isConfirmingActiveDelete = Boolean(activeSlotSummary && confirmDeleteIdx === selectedIdx);

    return (
      <div className="j92-shell csel-gh-stage">
        <img
          src={assetUrl('./assets/maps/story_prologue_ghibli.jpg')}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="csel-gh-bg-img"
        />
        <div className="csel-gh-bg-sunlight" aria-hidden="true" />
        <div className="csel-gh-bg-vignette" aria-hidden="true" />
        <div className="j92-shell-corner-tl" aria-hidden="true" />
        <div className="j92-shell-corner-tr" aria-hidden="true" />

        <header className="j92-shell-topbar">
          <div className="j92-shell-topbar-left">
            <button
              type="button"
              className="j92-plaque-btn"
              onClick={onBack}
              style={{ padding: '4px 14px', fontSize: 12.5 }}
            >
              返回封面
            </button>
          </div>
          <div className="j92-shell-crown">选择角色</div>
          <div className="j92-shell-topbar-right csel-gh-topbar-right">
            <div className="csel-gh-acct-pill" title={`趣丸号 ${authUser.quwanId} · ${authUser.username}`}>
              <span className="csel-gh-acct-id-wrap">
                <span className="csel-gh-acct-label">趣丸号</span>
                <span className="csel-gh-acct-num tabular">{authUser.quwanId}</span>
              </span>
              <span className="csel-gh-acct-sep" aria-hidden="true" />
              <span className="csel-gh-acct-user">{authUser.username}</span>
              <button
                type="button"
                className={`csel-gh-copy-btn${copiedQuwan ? ' is-active' : ''}`}
                onClick={() => void handleCopyQuwanId()}
                aria-label="复制趣丸号"
                title="点击复制 8 位趣丸号"
              >
                {!copiedQuwan && <CopyIconSvg size={11} />}
                <span>{copiedQuwan ? '已复制 ✓' : '复制'}</span>
              </button>
            </div>
            <J92Button
              variant="danger"
              onClick={() => {
                audio.playSfx('click');
                void onLogout();
              }}
              style={{ padding: '4px 12px', fontSize: 12.5 }}
            >
              退出登录
            </J92Button>
          </div>
        </header>

        <main className="csel-gh-main">
          {errorMsg && (
            <div role="alert" className="csel-gh-banner csel-gh-banner--error">
              {errorMsg}
            </div>
          )}

          {inlineNotice && (
            <div role="status" className="csel-gh-banner csel-gh-banner--notice">
              {inlineNotice}
            </div>
          )}

          {showLegacyMigration && legacySaves[0] && (
            <div className="csel-gh-migrate-strip">
              <span className="csel-gh-migrate-text">
                发现之前的角色【{legacySaves[0].save.playerName}】（徽章 {legacySaves[0].save.badges.length} 枚），要带进当前账号吗？
              </span>
              <J92Button
                variant="green"
                disabled={migrating}
                onClick={() => void handleMigrateLegacy()}
                style={{ padding: '4px 12px', fontSize: 12 }}
              >
                {migrating ? '导入中…' : '带回角色'}
              </J92Button>
            </div>
          )}

          <div className="csel-gh-grid">
            {/* Left Column (~56%): Hero Departure Terrace & Trainer Passport */}
            <section className="csel-gh-terrace-col" aria-label="当前选中角色详情">
              {activeSlotSummary && activeHeroSprite ? (
                <>
                  <div className="csel-gh-terrace-tag">
                    <J92PokeOrb size={18} variant="normal" />
                    <span>
                      槽位 {selectedIdx + 1}
                      {activeSlotSummary.serverName ? ` · ${activeSlotSummary.serverName}` : ''}
                    </span>
                  </div>
                  <div className={`csel-gh-terrace${hasTopStrip ? ' csel-gh-terrace--compact' : ''}`}>
                    <div className="csel-gh-terrace-sun" aria-hidden="true" />
                    <div className="csel-gh-plinth" aria-hidden="true">
                      <div className="csel-gh-plinth-inner" />
                    </div>

                    <div className="csel-gh-duo">
                      <div className="csel-gh-hero-figure">
                        <div className="csel-gh-shadow-hero" aria-hidden="true" />
                        <img
                          src={activeHeroSprite}
                          alt={activeSlotSummary.playerName}
                          draggable={false}
                          className="csel-gh-hero-img"
                        />
                      </div>
                      {activeLeadDisplayId && (
                        <div
                          className="csel-gh-companion-figure"
                          title={activeLead?.nickname || getSpecies(activeLeadDisplayId).name}
                        >
                          <div className="csel-gh-shadow-pet" aria-hidden="true" />
                          <div className="csel-gh-companion-bob">
                            <LoginSpriteThumb
                              speciesId={activeLeadDisplayId}
                              isShiny={Boolean(activeLead?.isShiny)}
                              alt={activeLead?.nickname || getSpecies(activeLeadDisplayId).name}
                              size={hasTopStrip ? 82 : 94}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Lower Warm Cream-Parchment Trainer Passport */}
                  <div className="csel-gh-passport" key={`pass-${selectedIdx}-${activeSlotSummary.version}`}>
                    <div className="csel-gh-passport-trim" aria-hidden="true" />
                    <span className="csel-gh-rivet csel-gh-rivet--tl" aria-hidden="true" />
                    <span className="csel-gh-rivet csel-gh-rivet--tr" aria-hidden="true" />
                    <span className="csel-gh-rivet csel-gh-rivet--bl" aria-hidden="true" />
                    <span className="csel-gh-rivet csel-gh-rivet--br" aria-hidden="true" />

                    <div className="csel-gh-passport-body">
                      <div className="csel-gh-pass-head">
                        <div className="csel-gh-pass-identity">
                          <div className="csel-gh-pass-name-row">
                            <h2 className="csel-gh-pass-name" title={activeSlotSummary.playerName}>
                              {activeSlotSummary.playerName}
                            </h2>
                            <span className="csel-gh-loc-badge" title={activeMapName}>
                              <MapPinIconSvg size={13} />
                              <span>{activeMapName}</span>
                            </span>
                          </div>
                        </div>

                        <div className="csel-gh-pass-tools">
                          <button
                            type="button"
                            className={`csel-gh-pass-id-btn tabular${copiedQuwan ? ' is-active' : ''}`}
                            onClick={() => void handleCopyQuwanId()}
                            title="点击复制趣丸号"
                            aria-label={`复制趣丸号 ${authUser.quwanId}`}
                          >
                            <span>趣丸号 {authUser.quwanId}</span>
                            <span className="csel-gh-pass-id-tag">
                              {copiedQuwan ? '已复制 ✓' : '复制'}
                            </span>
                          </button>

                          <button
                            type="button"
                            className="csel-gh-pass-del-btn"
                            aria-label={`删除角色 ${activeSlotSummary.playerName}`}
                            onClick={() => {
                              audio.playSfx('click');
                              setConfirmDeleteIdx(selectedIdx);
                            }}
                          >
                            删除角色
                          </button>
                        </div>
                      </div>

                      <div className="csel-gh-ledger">
                        <div className="csel-gh-stats-row">
                          <span className="csel-gh-stat-chip csel-gh-stat-chip--lv">
                            {activeLead ? (
                              <>
                                <span className="csel-gh-stat-val">Lv.{activeLead.level}</span>
                                <span>{activeLead.nickname || getSpecies(getDisplaySpeciesId(activeLead)).name}</span>
                              </>
                            ) : (
                              <>
                                <span>初始伙伴</span>
                                <span className="csel-gh-stat-val">{activeStarterSpecies?.name ?? '精灵伙伴'}</span>
                              </>
                            )}
                          </span>

                          <span className="csel-gh-stat-chip">
                            <LoginYellowStar filled size={14} />
                            <span>徽章</span>
                            <span className="csel-gh-stat-val">{activeSlotSummary.badgeCount}</span>
                            <span>枚</span>
                          </span>

                          <span className="csel-gh-stat-chip">
                            <PearlIconSvg size={15} />
                            <span>珍珠</span>
                            <span className="csel-gh-stat-val">
                              {activeSlotSummary.pearls.toLocaleString()}
                            </span>
                          </span>
                        </div>

                        <div className="csel-gh-team-row">
                          <div className="csel-gh-team-meta">
                            <span className="csel-gh-team-title">同行伙伴</span>
                            <span className="csel-gh-team-count">
                              {activeParty.length > 0 ? `${activeParty.length} / 6` : '首发伙伴'}
                            </span>
                          </div>
                          <div className="csel-gh-team-slots">
                            {[0, 1, 2, 3, 4, 5].map((partyPos) => {
                              const pet = activeParty[partyPos];
                              if (pet) {
                                const displayId = getDisplaySpeciesId(pet);
                                const petName = pet.nickname || getSpecies(displayId).name;
                                return (
                                  <div
                                    key={pet.uid}
                                    className="csel-gh-team-cell"
                                    title={`${petName} · Lv.${pet.level}`}
                                  >
                                    <LoginSpriteThumb
                                      speciesId={displayId}
                                      isShiny={Boolean(pet.isShiny)}
                                      alt={petName}
                                      size={38}
                                    />
                                    <span className="csel-gh-team-lv">Lv.{pet.level}</span>
                                  </div>
                                );
                              }
                              if (activeParty.length === 0 && partyPos === 0 && activeSlotSummary.starterId) {
                                const starterName = getSpecies(activeSlotSummary.starterId).name;
                                return (
                                  <div
                                    key="starter-lead"
                                    className="csel-gh-team-cell"
                                    title={`初始伙伴：${starterName}`}
                                  >
                                    <LoginSpriteThumb
                                      speciesId={activeSlotSummary.starterId}
                                      alt={starterName}
                                      size={38}
                                    />
                                    <span className="csel-gh-team-lv">首发</span>
                                  </div>
                                );
                              }
                              return (
                                <div
                                  key={`empty-${partyPos}`}
                                  className="csel-gh-team-cell csel-gh-team-cell--empty"
                                  aria-hidden="true"
                                >
                                  <MiniBallMarkSvg />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <div className="csel-gh-pass-foot">
                        <button
                          type="button"
                          className="csel-gh-cta-btn"
                          aria-label="进入冒险"
                          disabled={activeSlotBusy}
                          onClick={() => void handleEnterSlot(selectedIdx)}
                        >
                          <CompassArrowSvg size={20} />
                          <span>{activeSlotBusy ? '正在进入…' : '进入冒险'}</span>
                        </button>
                      </div>
                    </div>

                    {isConfirmingActiveDelete && (
                      <div className="csel-gh-del-overlay" role="alertdialog" aria-label="确认删除角色">
                        <span className="csel-gh-del-badge">谨慎操作</span>
                        <h3 className="csel-gh-del-title">
                          确认删除角色【{activeSlotSummary.playerName}】？
                        </h3>
                        <p className="csel-gh-del-desc">
                          删除后将清空槽位 {selectedIdx + 1} 的角色数据，且无法找回。
                        </p>
                        <div className="csel-gh-del-actions">
                          <J92Button
                            variant="copper"
                            onClick={() => {
                              audio.playSfx('click');
                              setConfirmDeleteIdx(null);
                            }}
                            style={{ padding: '6px 18px', fontSize: 13 }}
                          >
                            取消
                          </J92Button>
                          <J92Button
                            variant="danger"
                            disabled={activeSlotBusy}
                            onClick={() => void handleDeleteConfirm(selectedIdx)}
                            style={{ padding: '6px 18px', fontSize: 13 }}
                          >
                            {activeSlotBusy ? '删除中…' : '确认删除'}
                          </J92Button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Empty Slot Selected: Sunlit New Trainer Emblem & Starters */}
                  <div className="csel-gh-terrace-tag">
                    <J92PokeOrb size={18} variant="normal" />
                    <span>槽位 {selectedIdx + 1} · 新旅程</span>
                  </div>
                  <div className={`csel-gh-terrace${hasTopStrip ? ' csel-gh-terrace--compact' : ''}`}>
                    <div className="csel-gh-terrace-sun" aria-hidden="true" />
                    <div className="csel-gh-plinth" aria-hidden="true">
                      <div className="csel-gh-plinth-inner" />
                    </div>

                    <div className="csel-gh-empty-showcase">
                      <div className="csel-gh-seal-crest">
                        <div className="csel-gh-seal-halo" aria-hidden="true" />
                        <div className="csel-gh-seal-ring">
                          <J92PokeOrb size={hasTopStrip ? 48 : 56} variant="normal" />
                        </div>
                      </div>
                      <div className="csel-gh-starter-trio">
                        <div className="csel-gh-starter-peek" title="幼芽鹿">
                          <LoginSpriteThumb speciesId="youyalu" alt="幼芽鹿" size={hasTopStrip ? 64 : 74} />
                        </div>
                        <div className="csel-gh-starter-peek csel-gh-starter-peek--mid" title="火心兔">
                          <LoginSpriteThumb speciesId="huoxintu" alt="火心兔" size={hasTopStrip ? 70 : 80} />
                        </div>
                        <div className="csel-gh-starter-peek csel-gh-starter-peek--right" title="波波熊">
                          <LoginSpriteThumb speciesId="boboxiong" alt="波波熊" size={hasTopStrip ? 64 : 74} />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* New Trainer Invitation Passport */}
                  <div className="csel-gh-passport" key={`invite-${selectedIdx}`}>
                    <div className="csel-gh-passport-trim" aria-hidden="true" />
                    <span className="csel-gh-rivet csel-gh-rivet--tl" aria-hidden="true" />
                    <span className="csel-gh-rivet csel-gh-rivet--tr" aria-hidden="true" />
                    <span className="csel-gh-rivet csel-gh-rivet--bl" aria-hidden="true" />
                    <span className="csel-gh-rivet csel-gh-rivet--br" aria-hidden="true" />

                    <div className="csel-gh-passport-body">
                      <div className="csel-gh-pass-head">
                        <div className="csel-gh-pass-identity">
                          <div className="csel-gh-pass-name-row">
                            <h2 className="csel-gh-pass-name">新训练师启程邀请</h2>
                            <span className="csel-gh-loc-badge">
                              <MapPinIconSvg size={13} />
                              <span>槽位 {selectedIdx + 1} · 源深镇出发</span>
                            </span>
                          </div>
                        </div>

                        <div className="csel-gh-pass-tools">
                          <button
                            type="button"
                            className={`csel-gh-pass-id-btn tabular${copiedQuwan ? ' is-active' : ''}`}
                            onClick={() => void handleCopyQuwanId()}
                            title="点击复制趣丸号"
                            aria-label={`复制趣丸号 ${authUser.quwanId}`}
                          >
                            <span>趣丸号 {authUser.quwanId}</span>
                            <span className="csel-gh-pass-id-tag">
                              {copiedQuwan ? '已复制 ✓' : '复制'}
                            </span>
                          </button>
                        </div>
                      </div>

                      <div className="csel-gh-ledger">
                        <p className="csel-gh-invite-copy">
                          挑选你的第一位初始伙伴，开启全新的趣丸岛旅程！
                        </p>
                        <div className="csel-gh-invite-starters">
                          <span className="csel-gh-invite-chip">
                            <span className="csel-gh-invite-dot csel-gh-invite-dot--grass" aria-hidden="true" />
                            <span>草系 · 幼芽鹿</span>
                          </span>
                          <span className="csel-gh-invite-chip">
                            <span className="csel-gh-invite-dot csel-gh-invite-dot--fire" aria-hidden="true" />
                            <span>火系 · 火心兔</span>
                          </span>
                          <span className="csel-gh-invite-chip">
                            <span className="csel-gh-invite-dot csel-gh-invite-dot--water" aria-hidden="true" />
                            <span>水系 · 波波熊</span>
                          </span>
                        </div>
                      </div>

                      <div className="csel-gh-pass-foot">
                        <button
                          type="button"
                          className="csel-gh-cta-btn csel-gh-cta-btn--create"
                          aria-label="创建新角色"
                          onClick={() => {
                            audio.playSfx('click');
                            onCreateNew(selectedIdx, authUser.quwanId);
                          }}
                        >
                          <J92PokeOrb size={22} variant="normal" />
                          <span>创建新角色</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </section>

            {/* Right Column (~42%): 3 Tactile Save Slot Bookmarks */}
            <aside className="csel-gh-slots-col" aria-label="角色存档槽位列表">
              <div className="csel-gh-slots-head">
                <span className="csel-gh-slots-title">
                  <J92PokeOrb size={18} variant="normal" />
                  <span>冒险档案</span>
                </span>
                <span className="csel-gh-slots-count tabular">{filledCount} / 3 个角色</span>
              </div>

              <div className={`csel-gh-slots-list${hasTopStrip ? ' csel-gh-slots-list--compact' : ''}`}>
                {([0, 1, 2] as const).map((idx) => {
                  const summary: SaveSlotSummary | null = serverSlots[idx];
                  const cached: SaveSlot | null = cachedStore.slots[idx];
                  const isSelected = selectedIdx === idx;
                  const lead = cached
                    ? (cached.party.find((p) => p.uid === cached.followUid) ?? cached.party[0] ?? null)
                    : null;
                  const leadDisplayId = lead ? getDisplaySpeciesId(lead) : summary?.starterId ?? null;
                  const heroSprite = summary
                    ? assetUrl(
                        resolveHeroCostumeSprite(
                          cached?.gender === 'F' ? 'girl' : 'boy',
                          cached?.equippedCostumeId,
                        ),
                      )
                    : null;
                  const mapName = summary
                    ? (MAPS[summary.mapId as MapId]?.name ?? summary.mapId)
                    : '';

                  return (
                    <div
                      key={idx}
                      className={`j92-role-card csel-gh-slot csel-gh-bookmark${summary ? ' is-filled' : ''}${isSelected ? ' is-selected' : ''}`}
                      onClick={() => {
                        if (busySlotIdx !== null) return;
                        audio.playSfx('click');
                        setSelectedIdx(idx);
                        setConfirmDeleteIdx(null);
                      }}
                      onDoubleClick={() => {
                        if (busySlotIdx !== null) return;
                        if (summary) {
                          setSelectedIdx(idx);
                          void handleEnterSlot(idx);
                        } else {
                          onCreateNew(idx, authUser.quwanId);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (busySlotIdx !== null) return;
                          audio.playSfx('click');
                          setSelectedIdx(idx);
                          setConfirmDeleteIdx(null);
                        }
                      }}
                      aria-label={
                        summary
                          ? `角色槽位 ${idx + 1}：${summary.playerName}`
                          : `空槽位 ${idx + 1}：创建新角色`
                      }
                    >
                      <div className="csel-gh-bm-ribbon" aria-hidden="true" />
                      <div className="csel-gh-bm-inner">
                        {summary && heroSprite ? (
                          <>
                            <div className="csel-gh-bm-art">
                              <div className="csel-gh-bm-shadow" aria-hidden="true" />
                              <img
                                src={heroSprite}
                                alt={summary.playerName}
                                draggable={false}
                                className="csel-gh-bm-hero"
                              />
                              {leadDisplayId && (
                                <div className="csel-gh-bm-pet">
                                  <LoginSpriteThumb
                                    speciesId={leadDisplayId}
                                    isShiny={Boolean(lead?.isShiny)}
                                    alt={lead?.nickname || getSpecies(leadDisplayId).name}
                                    size={42}
                                  />
                                </div>
                              )}
                            </div>

                            <div className="csel-gh-bm-info">
                              <div className="csel-gh-bm-top">
                                <span className="csel-gh-bm-slotnum">槽位 {idx + 1}</span>
                                <span className="csel-gh-bm-name" title={summary.playerName}>
                                  {summary.playerName}
                                </span>
                              </div>
                              <div className="csel-gh-bm-map" title={mapName}>
                                {mapName}
                              </div>
                              <div className="csel-gh-bm-meta">
                                <span className="csel-gh-bm-pill">
                                  {lead ? `Lv.${lead.level}` : getSpecies(summary.starterId).name}
                                </span>
                                <span className="csel-gh-bm-pill">
                                  <LoginYellowStar filled size={11} />
                                  <span>{summary.badgeCount} 徽章</span>
                                </span>
                              </div>
                            </div>

                            <span
                              className={`csel-gh-bm-status${isSelected ? ' csel-gh-bm-status--active' : ''}`}
                            >
                              {isSelected ? '当前选中' : '切换'}
                            </span>
                          </>
                        ) : (
                          <>
                            <div className="csel-gh-bm-orb-well" aria-hidden="true">
                              <J92PokeOrb size={56} variant="watermark" />
                            </div>
                            <div className="csel-gh-bm-info">
                              <span className="csel-gh-bm-empty-title">
                                槽位 {idx + 1} · 空存档槽位
                              </span>
                              <span className="csel-gh-bm-empty-sub">
                                开启一段全新的趣丸岛旅程
                              </span>
                            </div>
                            {isSelected ? (
                              <span className="csel-gh-bm-status csel-gh-bm-status--active">
                                当前选中
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="csel-gh-bm-create-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  audio.playSfx('click');
                                  onCreateNew(idx, authUser.quwanId);
                                }}
                                onDoubleClick={(e) => e.stopPropagation()}
                              >
                                创建新角色
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="csel-gh-slots-tip">
                点击切换档案 · 双击角色卡片可直接进入冒险
              </div>
            </aside>
          </div>
        </main>
      </div>
    );
  }

  return (
    <J92StageShell
      title={mode === 'register' ? '注册账号' : '账号登录'}
      leftSlot={
        <button
          type="button"
          className="j92-plaque-btn"
          onClick={onBack}
          style={{ padding: '4px 14px', fontSize: 12.5 }}
        >
          返回封面
        </button>
      }
      rightSlot={
        <span
          style={{
            fontSize: 12,
            fontWeight: 800,
            color: '#F59B56',
            whiteSpace: 'nowrap',
            textShadow: '0 1px 0 #140502',
          }}
        >
          温馨提示：请谨记你的账号和密码哦！
        </span>
      }
      innerStyle={{
        padding: '12px 26px 14px',
        justifyContent: 'space-between',
        gap: 8,
      }}
    >
      {errorMsg && (
        <div
          role="alert"
          style={{
            padding: '5px 12px',
            borderRadius: 5,
            background: 'linear-gradient(180deg, #6E1510 0%, #420B08 100%)',
            border: '1.5px solid #F87171',
            color: '#FFE4E0',
            fontSize: 12.5,
            fontWeight: 900,
            textAlign: 'center',
          }}
        >
          {errorMsg}
        </div>
      )}

      {inlineNotice && (
        <div
          role="status"
          style={{
            padding: '5px 12px',
            borderRadius: 5,
            background: 'linear-gradient(180deg, #6A3D0E 0%, #3E2106 100%)',
            border: '1.5px solid #FACC15',
            color: '#FFF4B8',
            fontSize: 12.5,
            fontWeight: 900,
            textAlign: 'center',
          }}
        >
          {inlineNotice}
        </div>
      )}

      {authLoading ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#FFE8A3',
            fontSize: 15,
            fontWeight: 900,
          }}
        >
          正在连接趣丸岛…
        </div>
      ) : (
        /* ==================== 1:1 2013 未登录：账号登录 / 注册账号 (7k7k_v1_01) ==================== */
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '146px 1fr 146px',
              alignItems: 'start',
              gap: 10,
              paddingTop: 2,
            }}
          >
            {/* 左上经典「注册账号」斜切牌 + 漂浮波波吉祥物 */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className="j92-plaque-btn"
                onClick={() => {
                  audio.playSfx('click');
                  setMode((m) => (m === 'login' ? 'register' : 'login'));
                  setErrorMsg(null);
                }}
              >
                {mode === 'login' ? '注册账号' : '返回登录'}
              </button>
              <img
                src={assetUrl('./assets/sprites/bobo.png')}
                alt="波波"
                draggable={false}
                className="sprite-idle"
                style={{
                  width: 56,
                  height: 56,
                  objectFit: 'contain',
                  filter: 'drop-shadow(0 3px 4px rgba(0,0,0,0.6))',
                }}
              />
            </div>

            {/* 中央原版深棕红暗槽表单 */}
            <form
              onSubmit={(e) => void handleAuthSubmit(e)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: mode === 'register' ? 7 : 10,
                paddingTop: 4,
              }}
            >
              <label style={{ display: 'grid', gridTemplateColumns: '86px 1fr', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    fontSize: 16,
                    fontWeight: 900,
                    color: '#FFE6A0',
                    textAlign: 'right',
                    letterSpacing: '0.06em',
                    WebkitTextStroke: '2.4px #5C1A08',
                    paintOrder: 'stroke fill',
                  }}
                >
                  {mode === 'login' ? '趣丸号' : '账号名'}
                </span>
                <input
                  type="text"
                  name={mode === 'login' ? 'identifier' : 'username'}
                  autoComplete={mode === 'login' ? 'username' : 'off'}
                  maxLength={24}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={mode === 'login' ? '账号名或 8 位趣丸号' : '3~24 位字母、数字或中文'}
                  className="j92-field-input"
                />
              </label>

              <label style={{ display: 'grid', gridTemplateColumns: '86px 1fr', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    fontSize: 16,
                    fontWeight: 900,
                    color: '#FFE6A0',
                    textAlign: 'right',
                    letterSpacing: '0.16em',
                    WebkitTextStroke: '2.4px #5C1A08',
                    paintOrder: 'stroke fill',
                  }}
                >
                  密码
                </span>
                <input
                  type="password"
                  name="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码（至少 6 位）"
                  className="j92-field-input"
                />
              </label>

              {mode === 'register' && (
                <label style={{ display: 'grid', gridTemplateColumns: '86px 1fr', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      fontSize: 14,
                      fontWeight: 900,
                      color: '#FFE6A0',
                      textAlign: 'right',
                      WebkitTextStroke: '2px #5C1A08',
                      paintOrder: 'stroke fill',
                    }}
                  >
                    确认密码
                  </span>
                  <input
                    type="password"
                    name="confirmPassword"
                    autoComplete="new-password"
                    maxLength={128}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="请再次输入密码"
                    className="j92-field-input"
                  />
                </label>
              )}

              <button type="submit" style={{ display: 'none' }} aria-hidden="true" />
            </form>

            {/* 右侧经典荧光绿勾选「记住账号」 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 10 }}>
              {mode === 'login' ? (
                <LoginGreenCheckbox
                  checked={rememberId}
                  label="记住账号"
                  onToggle={() => setRememberId((v) => !v)}
                />
              ) : (
                <span style={{ fontSize: 11.5, fontWeight: 700, color: '#D8B288', lineHeight: 1.4 }}>
                  注册后自动分配专属 8 位趣丸号
                </span>
              )}
            </div>
          </div>

          {/* 中央大金色发光圆钮（7k7k_v1_01 标志性锚点！） */}
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', margin: '2px 0' }}>
            <button
              type="button"
              disabled={submitting}
              className="j92-coin-btn"
              onClick={() => void handleAuthSubmit()}
              aria-label={mode === 'login' ? '登录游戏' : '确认注册'}
            >
              <span style={{ fontSize: submitting ? 15 : 27 }}>
                {submitting ? (mode === 'login' ? '登录中' : '注册中') : mode === 'login' ? '登录' : '注册'}
              </span>
            </button>
          </div>

          {/* 底部 3 张经典竖版暗红球纹角色槽位预览 */}
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 48 }}>
            {([0, 1, 2] as const).map((slotN) => (
              <div
                key={slotN}
                aria-hidden="true"
                className="j92-role-card"
                style={{ width: 150, height: 174, cursor: 'default', opacity: 0.88 }}
              >
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <J92PokeOrb size={96} variant="watermark" />
                </div>
                <div className="j92-role-nameplate is-empty" style={{ fontSize: 11, color: '#C7926A' }}>
                  角色槽位 {slotN + 1}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </J92StageShell>
  );
};
