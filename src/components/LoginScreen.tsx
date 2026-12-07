import React, { useEffect, useMemo, useState } from 'react';
import type { AuthUser, SaveSlotSummary, SaveSlotsTuple } from '../../shared/protocol.ts';
import type { MapId, SaveSlot } from '../data/types.ts';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import { MAPS } from '../data/world.ts';
import { isApiError, loginAccount, registerAccount } from '../engine/api.ts';
import { trackEvent } from '../engine/telemetry.ts';
import { audio } from '../engine/audio.ts';
import { getDisplaySpeciesId } from '../engine/core.ts';
import type { LegacySaveCandidate, SaveStore } from '../engine/save.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { UiIcon, resolveHeroCostumeSprite } from './FlashChrome.tsx';
import { SpriteBallIcon } from './Icons.tsx';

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
  const [fallback, setFallback] = useState(false);
  useEffect(() => setFallback(false), [speciesId, isShiny]);
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny && !fallback));
  const filter = getSpriteShinyFilter(speciesId, isShiny, fallback);

  return (
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      draggable={false}
      onError={() => {
        if (isShiny && !fallback) setFallback(true);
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

  useEffect(() => {
    setMode(initialMode);
    setErrorMsg(null);
  }, [initialMode]);

  const defaultIdx: 0 | 1 | 2 = useMemo(() => {
    if (cachedStore.lastSlotIndex !== null && serverSlots[cachedStore.lastSlotIndex]) {
      return cachedStore.lastSlotIndex;
    }
    const firstUsed = serverSlots.findIndex(Boolean);
    return (firstUsed >= 0 ? firstUsed : 0) as 0 | 1 | 2;
  }, [cachedStore.lastSlotIndex, serverSlots]);

  const [selectedIdx, setSelectedIdx] = useState<0 | 1 | 2>(defaultIdx);

  useEffect(() => {
    if (!serverSlots[selectedIdx]) {
      const firstUsed = serverSlots.findIndex(Boolean);
      if (firstUsed >= 0) {
        setSelectedIdx(firstUsed as 0 | 1 | 2);
      }
    }
  }, [serverSlots, selectedIdx]);

  useEffect(() => {
    if (!inlineNotice) return;
    const t = window.setTimeout(() => setInlineNotice(null), 3200);
    return () => window.clearTimeout(t);
  }, [inlineNotice]);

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

  const cardHeight = showLegacyMigration ? 204 : 234;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      {/* 阳光封面背景（零模糊） */}
      <img
        src={assetUrl('./assets/maps/splash_cover.jpg')}
        alt="趣丸岛背景"
        draggable={false}
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(ellipse at 50% 45%, rgba(28, 12, 4, 0.3) 0%, rgba(18, 6, 2, 0.58) 100%)',
        }}
      />

      {/* 主棕红斜切金属框（严格 <= 520px 高度，零裁剪溢出） */}
      <div
        className="flash-panel"
        style={{
          position: 'relative',
          zIndex: 2,
          width: 836,
          maxWidth: 'calc(100% - 28px)',
          maxHeight: 520,
          borderRadius: 12,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          boxShadow:
            'inset 0 0 0 2.5px #E6931B, inset 0 0 0 5px #57250B, 0 14px 30px rgba(10, 3, 1, 0.72), 0 4px 0 #1B0904',
          animation: 'modalPop 180ms var(--ease-bounce)',
        }}
      >
        {/* 顶栏 */}
        <div className="flash-modal-header" style={{ padding: '6px 14px' }}>
          <div style={{ flex: '0 1 auto', minWidth: 92, display: 'flex', alignItems: 'center' }}>
            <button
              type="button"
              className="flash-btn-secondary"
              onClick={onBack}
              style={{ padding: '5px 13px', fontSize: 13, whiteSpace: 'nowrap' }}
            >
              返回封面
            </button>
          </div>

          <div className="flash-title-crown" style={{ flexShrink: 0 }}>
            <UiIcon name="party" size={22} />
            <span>{authUser ? '选择角色' : mode === 'register' ? '注册新账号' : '账号登录'}</span>
          </div>

          <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
            {authUser ? (
              <>
                <span
                  className="tabular"
                  title={`趣丸号 ${authUser.quwanId} · ${authUser.username}`}
                  style={{
                    padding: '3px 10px',
                    fontSize: 12,
                    fontWeight: 900,
                    color: '#FFF7D4',
                    background: 'linear-gradient(180deg, #4B2214 0%, #2B1007 100%)',
                    border: '2px solid #D8902C',
                    borderRadius: 999,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: 250,
                  }}
                >
                  趣丸号 {authUser.quwanId} · {authUser.username}
                </span>
                <button
                  type="button"
                  className="flash-btn-danger"
                  onClick={() => {
                    audio.playSfx('click');
                    void onLogout();
                  }}
                  style={{ padding: '4px 11px', fontSize: 12.5, whiteSpace: 'nowrap', flexShrink: 0 }}
                >
                  退出登录
                </button>
              </>
            ) : (
              <span
                style={{
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: 800,
                  color: '#3A1905',
                  background: 'linear-gradient(180deg, #FFF7D4 0%, #F3D482 100%)',
                  border: '2px solid #1B0904',
                  borderRadius: 999,
                  boxShadow: '0 2px 0 #1B0904',
                  whiteSpace: 'nowrap',
                }}
              >
                温馨提示：请谨记你的账号和密码哦！
              </span>
            )}
          </div>
        </div>

        <div style={{ padding: '12px 18px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {errorMsg && (
            <div
              role="alert"
              style={{
                padding: '6px 14px',
                borderRadius: 7,
                background: 'linear-gradient(180deg, #FEE2E2 0%, #FCA5A5 100%)',
                border: '2px solid #7F1D1D',
                color: '#7F1D1D',
                fontSize: 13,
                fontWeight: 900,
                textAlign: 'center',
                boxShadow: '0 2px 0 #1B0904',
              }}
            >
              {errorMsg}
            </div>
          )}

          {inlineNotice && (
            <div
              role="status"
              style={{
                padding: '6px 14px',
                borderRadius: 7,
                background: 'linear-gradient(180deg, #FFF4B8 0%, #F6C84C 100%)',
                border: '2px solid #1B0904',
                color: '#2B1203',
                fontSize: 13,
                fontWeight: 900,
                textAlign: 'center',
                boxShadow: '0 2px 0 #1B0904',
              }}
            >
              {inlineNotice}
            </div>
          )}

          {authLoading ? (
            <div
              className="flash-inset"
              style={{
                padding: '48px 20px',
                textAlign: 'center',
                color: '#FFE8A3',
                fontSize: 15,
                fontWeight: 900,
              }}
            >
              正在连接趣丸岛…
            </div>
          ) : !authUser ? (
            /* ==================== 未登录：账号登录 / 注册新账号 ==================== */
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div className="sn-tabs" role="tablist" aria-label="通行证模式切换">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'login'}
                    className={`sn-tab ${mode === 'login' ? 'active' : ''}`}
                    onClick={() => {
                      audio.playSfx('click');
                      setMode('login');
                      setErrorMsg(null);
                    }}
                  >
                    账号登录
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    className={`sn-tab ${mode === 'register' ? 'active' : ''}`}
                    onClick={() => {
                      audio.playSfx('click');
                      setMode('register');
                      setErrorMsg(null);
                    }}
                  >
                    注册新账号
                  </button>
                </div>

                <span style={{ fontSize: 12.5, fontWeight: 800, color: '#F5D6A2' }}>
                  {mode === 'login'
                    ? '输入账号名或 8 位趣丸号即可继续你的冒险'
                    : '注册后将为你分配专属 8 位趣丸号'}
                </span>
              </div>

              <div
                className="flash-inset"
                style={{
                  padding: '16px 18px',
                  display: 'grid',
                  gridTemplateColumns: '148px 1fr 122px',
                  gap: 16,
                  alignItems: 'center',
                  background: 'linear-gradient(180deg, #2D1109 0%, #1B0804 100%)',
                }}
              >
                {/* 左侧可乐吉祥物 */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 6,
                    textAlign: 'center',
                  }}
                >
                  <img
                    src={assetUrl('./assets/sprites/kele.png')}
                    alt="可乐"
                    draggable={false}
                    className="sprite-idle"
                    style={{
                      width: 82,
                      height: 82,
                      objectFit: 'contain',
                      filter: 'drop-shadow(0 4px 4px rgba(0,0,0,0.55))',
                    }}
                  />
                  <span style={{ fontSize: 12, fontWeight: 800, color: '#FFD98E', lineHeight: 1.35 }}>
                    {mode === 'login' ? '欢迎回到趣丸岛！' : '创建你的趣丸通行证'}
                  </span>
                </div>

                {/* 中间表单 */}
                <form
                  onSubmit={(e) => void handleAuthSubmit(e)}
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <label style={{ display: 'grid', gridTemplateColumns: '88px 1fr', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE4A3', textAlign: 'right' }}>
                      {mode === 'login' ? '账号 / 趣丸号' : '训练师账号'}
                    </span>
                    <input
                      type="text"
                      name={mode === 'login' ? 'identifier' : 'username'}
                      autoComplete={mode === 'login' ? 'username' : 'off'}
                      maxLength={24}
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder={
                        mode === 'login' ? '请输入账号名或 8 位趣丸号' : '3~24 位字母、数字或中文账号'
                      }
                      style={{
                        height: 36,
                        padding: '0 12px',
                        borderRadius: 6,
                        background: '#FFF9E8',
                        border: '2.5px solid #1B0904',
                        boxShadow: 'inset 0 2px 4px rgba(80, 35, 6, 0.25), 0 0 0 1.5px #B56E18',
                        color: '#2B1203',
                        fontSize: 14.5,
                        fontWeight: 900,
                      }}
                    />
                  </label>

                  <label style={{ display: 'grid', gridTemplateColumns: '88px 1fr', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE4A3', textAlign: 'right' }}>
                      登录密码
                    </span>
                    <input
                      type="password"
                      name="password"
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="请输入密码（至少 6 位）"
                      style={{
                        height: 36,
                        padding: '0 12px',
                        borderRadius: 6,
                        background: '#FFF9E8',
                        border: '2.5px solid #1B0904',
                        boxShadow: 'inset 0 2px 4px rgba(80, 35, 6, 0.25), 0 0 0 1.5px #B56E18',
                        color: '#2B1203',
                        fontSize: 14.5,
                        fontWeight: 900,
                      }}
                    />
                  </label>

                  {mode === 'register' ? (
                    <label style={{ display: 'grid', gridTemplateColumns: '88px 1fr', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE4A3', textAlign: 'right' }}>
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
                        style={{
                          height: 36,
                          padding: '0 12px',
                          borderRadius: 6,
                          background: '#FFF9E8',
                          border: '2.5px solid #1B0904',
                          boxShadow: 'inset 0 2px 4px rgba(80, 35, 6, 0.25), 0 0 0 1.5px #B56E18',
                          color: '#2B1203',
                          fontSize: 14.5,
                          fontWeight: 900,
                        }}
                      />
                    </label>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 96 }}>
                      <LoginGreenCheckbox
                        checked={rememberId}
                        label="记住账号"
                        onToggle={() => setRememberId((v) => !v)}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          audio.playSfx('click');
                          setMode('register');
                          setErrorMsg(null);
                        }}
                        style={{
                          fontSize: 12.5,
                          fontWeight: 800,
                          color: '#7CE8FF',
                          textDecoration: 'underline',
                          cursor: 'pointer',
                        }}
                      >
                        还没有账号？立即注册
                      </button>
                    </div>
                  )}

                  {/* 隐藏提交触发器，支持回车提交 */}
                  <button type="submit" style={{ display: 'none' }} aria-hidden="true" />
                </form>

                {/* 右侧发光圆形提交钮 */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleAuthSubmit()}
                    aria-label={mode === 'login' ? '登录游戏' : '确认注册'}
                    style={{
                      width: 102,
                      height: 102,
                      borderRadius: '50%',
                      background: submitting
                        ? 'radial-gradient(circle at 38% 28%, #EAE4D8 0%, #BEB3A4 72%, #8A7F74 100%)'
                        : 'radial-gradient(circle at 38% 28%, #FFFBE0 0%, #FFE04D 32%, #F58F10 72%, #C23C05 100%)',
                      border: '4px solid #1B0904',
                      boxShadow:
                        'inset 0 4px 0 rgba(255, 255, 240, 0.85), inset 0 -5px 0 rgba(120, 26, 2, 0.55), 0 0 0 3px #FFE26A, 0 0 22px rgba(255, 210, 64, 0.65), 0 5px 0 #1B0904',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: submitting ? 'wait' : 'pointer',
                      transition: 'transform 80ms ease, filter 80ms ease',
                    }}
                  >
                    <span
                      style={{
                        fontSize: submitting ? 17 : 25,
                        fontWeight: 900,
                        lineHeight: 1.05,
                        color: '#FFFDF5',
                        WebkitTextStroke: '3.8px #3A1002',
                        paintOrder: 'stroke fill',
                      }}
                    >
                      {submitting ? (mode === 'login' ? '登录中...' : '注册中...') : mode === 'login' ? '登录' : '注册'}
                    </span>
                    {!submitting && (
                      <span
                        style={{
                          marginTop: 2,
                          fontSize: 12,
                          fontWeight: 900,
                          color: '#3A1002',
                          letterSpacing: '0.06em',
                        }}
                      >
                        GO!
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {/* 底部说明条 */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: 10,
                }}
              >
                {[
                  { title: '3 位训练师角色', desc: '进度绑定账号，换设备也能继续冒险' },
                  { title: '8 位趣丸通行证', desc: '支持趣丸号或账号名随时快捷登录' },
                  { title: '同图实时相遇', desc: '进入源深镇与伙伴们同屏探索世界' },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="flash-subcard"
                    style={{
                      padding: '8px 12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE875' }}>{item.title}</span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#E8D0A8' }}>{item.desc}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            /* ==================== 已登录：3 个服务端角色存档槽位 ==================== */
            <>
              {showLegacyMigration && legacySaves[0] && (
                <div
                  className="flash-subcard"
                  style={{
                    padding: '6px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    background: 'linear-gradient(180deg, #52290E 0%, #2F1406 100%)',
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 800, color: '#FFE8A3' }}>
                    发现之前的角色【{legacySaves[0].save.playerName}】（徽章 {legacySaves[0].save.badges.length}），要带进账号里吗？
                  </span>
                  <button
                    type="button"
                    disabled={migrating}
                    className="flash-btn-green"
                    onClick={() => void handleMigrateLegacy()}
                    style={{ padding: '4px 12px', fontSize: 12.5, whiteSpace: 'nowrap', flexShrink: 0 }}
                  >
                    {migrating ? '导入中...' : '带回这个角色'}
                  </button>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 14 }}>
                {([0, 1, 2] as const).map((idx) => {
                  const summary: SaveSlotSummary | null = serverSlots[idx];
                  const cached: SaveSlot | null = cachedStore.slots[idx];
                  const isSelected = selectedIdx === idx;
                  const isConfirming = confirmDeleteIdx === idx;
                  const isBusy = busySlotIdx === idx;

                  const lead = cached
                    ? (cached.party.find((p) => p.uid === cached.followUid) ?? cached.party[0])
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
                  const mapLabel = summary ? (MAPS[summary.mapId as MapId]?.name ?? summary.mapId) : '';

                  return (
                    <div
                      key={idx}
                      onClick={() => {
                        setSelectedIdx(idx);
                        setConfirmDeleteIdx(null);
                      }}
                      onDoubleClick={() => {
                        if (summary) void handleEnterSlot(idx);
                        else onCreateNew(idx, authUser.quwanId);
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedIdx(idx);
                        }
                      }}
                      aria-label={
                        summary
                          ? `角色槽位 ${idx + 1}：${summary.playerName}`
                          : `空槽位 ${idx + 1}：创建新角色`
                      }
                      style={{
                        position: 'relative',
                        height: cardHeight,
                        borderRadius: 9,
                        overflow: 'hidden',
                        cursor: 'pointer',
                        background: summary
                          ? isSelected
                            ? 'linear-gradient(180deg, #562515 0%, #34130A 100%)'
                            : 'linear-gradient(180deg, #431B0F 0%, #280E07 100%)'
                          : isSelected
                            ? 'linear-gradient(180deg, #3D190F 0%, #230C06 100%)'
                            : 'linear-gradient(180deg, #2E120A 0%, #1C0804 100%)',
                        border: '3px solid #1B0904',
                        boxShadow: isSelected
                          ? 'inset 0 0 0 2.5px #FFE85E, 0 0 16px rgba(255, 224, 90, 0.55), 0 4px 0 #1B0904'
                          : 'inset 0 0 0 2px #8F5416, 0 3px 0 #1B0904',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        transition: 'transform 90ms ease, box-shadow 90ms ease',
                      }}
                    >
                      {/* 槽位角标 */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '6px 8px 0',
                        }}
                      >
                        <span
                          style={{
                            padding: '1px 8px',
                            fontSize: 12,
                            fontWeight: 900,
                            borderRadius: 4,
                            background: isSelected ? '#FFE14D' : '#1E0A05',
                            color: isSelected ? '#2B0F02' : '#D9BE94',
                            border: '1.5px solid #1B0904',
                          }}
                        >
                          {isSelected ? `已选 · 槽位 ${idx + 1}` : `槽位 ${idx + 1}`}
                        </span>

                        {summary && !isConfirming && (
                          <button
                            type="button"
                            aria-label={`删除角色 ${summary.playerName}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteIdx(idx);
                            }}
                            style={{
                              padding: '1px 7px',
                              fontSize: 12,
                              fontWeight: 800,
                              color: '#FFD7D2',
                              background: '#6E1812',
                              border: '1.5px solid #1B0904',
                              borderRadius: 4,
                            }}
                          >
                            删除
                          </button>
                        )}
                      </div>

                      {summary && heroSprite ? (
                        <>
                          <div
                            style={{
                              flex: 1,
                              display: 'flex',
                              alignItems: 'center',
                              padding: '2px 10px 4px 6px',
                              gap: 6,
                              minHeight: 0,
                            }}
                          >
                            {/* 真实全身换装主角立绘 */}
                            <div
                              style={{
                                position: 'relative',
                                width: 92,
                                height: 118,
                                flexShrink: 0,
                                display: 'flex',
                                alignItems: 'flex-end',
                                justifyContent: 'center',
                              }}
                            >
                              <div
                                aria-hidden="true"
                                style={{
                                  position: 'absolute',
                                  bottom: 2,
                                  width: 62,
                                  height: 14,
                                  borderRadius: '50%',
                                  background: 'rgba(15, 5, 2, 0.58)',
                                }}
                              />
                              <img
                                src={heroSprite}
                                alt={summary.playerName}
                                draggable={false}
                                style={{
                                  position: 'relative',
                                  zIndex: 1,
                                  width: 92,
                                  height: 114,
                                  objectFit: 'contain',
                                  objectPosition: 'center bottom',
                                  filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.45))',
                                }}
                              />
                            </div>

                            {/* 角色档案信息 */}
                            <div
                              style={{
                                flex: 1,
                                minWidth: 0,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                              }}
                            >
                              <div
                                style={{
                                  fontSize: 16,
                                  fontWeight: 900,
                                  color: '#FFF9E8',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  textShadow: '0 2px 0 #1B0904',
                                }}
                              >
                                {summary.playerName}
                              </div>
                              <div
                                className="tabular"
                                style={{
                                  fontSize: 12,
                                  fontWeight: 800,
                                  color: '#E2C598',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {mapLabel}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                                {leadDisplayId && (
                                  <div
                                    style={{
                                      width: 38,
                                      height: 38,
                                      borderRadius: 6,
                                      background: '#1E0905',
                                      border: '2px solid #C87B18',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      flexShrink: 0,
                                    }}
                                  >
                                    <LoginSpriteThumb
                                      speciesId={leadDisplayId}
                                      isShiny={Boolean(lead?.isShiny)}
                                      alt={lead?.nickname || getSpecies(leadDisplayId).name}
                                      size={32}
                                    />
                                  </div>
                                )}
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                  <span
                                    className="tabular"
                                    style={{
                                      fontSize: 12,
                                      fontWeight: 900,
                                      color: '#FFE46B',
                                    }}
                                  >
                                    {lead ? `Lv.${lead.level}` : `${summary.pearls.toLocaleString()} 珍珠`}
                                  </span>
                                  <span
                                    className="tabular"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 3,
                                      fontSize: 12,
                                      fontWeight: 800,
                                      color: '#9BE8FF',
                                    }}
                                  >
                                    <LoginYellowStar filled size={12} />
                                    徽章 {summary.badgeCount}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleEnterSlot(idx);
                            }}
                            style={{
                              width: '100%',
                              padding: '7px 10px',
                              background: isSelected
                                ? 'linear-gradient(180deg, #FFC845 0%, #DF6A0C 100%)'
                                : 'linear-gradient(180deg, #5A2814 0%, #37150A 100%)',
                              borderTop: '2px solid #1B0904',
                              fontSize: 13.5,
                              fontWeight: 900,
                              color: isSelected ? '#2B0F02' : '#FFE8A3',
                              textAlign: 'center',
                              cursor: isBusy ? 'wait' : 'pointer',
                            }}
                          >
                            {isBusy ? '正在进入…' : '进入冒险'}
                          </button>
                        </>
                      ) : (
                        <>
                          <div
                            style={{
                              flex: 1,
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 8,
                            }}
                          >
                            <div
                              style={{
                                width: 78,
                                height: 78,
                                borderRadius: '50%',
                                background: isSelected
                                  ? 'radial-gradient(circle, rgba(255, 224, 90, 0.34) 0%, transparent 72%)'
                                  : 'radial-gradient(circle, rgba(230, 147, 27, 0.16) 0%, transparent 72%)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <SpriteBallIcon size={54} variant={isSelected ? 'normal' : 'dim'} />
                            </div>
                            <span style={{ fontSize: 12, fontWeight: 800, color: '#D9BE94' }}>
                              空存档槽位
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCreateNew(idx, authUser.quwanId);
                            }}
                            style={{
                              width: '100%',
                              padding: '7px 10px',
                              background: isSelected
                                ? 'linear-gradient(180deg, #8EEB34 0%, #3DA10A 100%)'
                                : 'linear-gradient(180deg, #4B2011 0%, #2C1007 100%)',
                              borderTop: '2px solid #1B0904',
                              fontSize: 14,
                              fontWeight: 900,
                              color: isSelected ? '#133402' : '#FFE6A0',
                              textAlign: 'center',
                            }}
                          >
                            创建新角色
                          </button>
                        </>
                      )}

                      {/* 内联删除确认浮层 */}
                      {summary && isConfirming && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            position: 'absolute',
                            inset: 0,
                            zIndex: 5,
                            background: 'rgba(22, 6, 3, 0.94)',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 12,
                            padding: 14,
                            textAlign: 'center',
                          }}
                        >
                          <div style={{ fontSize: 15, fontWeight: 900, color: '#FFE89E' }}>
                            确认删除？
                          </div>
                          <div style={{ fontSize: 13, fontWeight: 700, color: '#FFD2C8', lineHeight: 1.4 }}>
                            角色【{summary.playerName}】删除后无法找回
                          </div>
                          <div style={{ display: 'flex', gap: 10 }}>
                            <button
                              type="button"
                              className="flash-btn-secondary"
                              onClick={() => setConfirmDeleteIdx(null)}
                              style={{ padding: '6px 16px', fontSize: 13 }}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              className="flash-btn-danger"
                              onClick={() => void handleDeleteConfirm(idx)}
                              style={{ padding: '6px 16px', fontSize: 13 }}
                            >
                              {isBusy ? '删除中...' : '删除'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
