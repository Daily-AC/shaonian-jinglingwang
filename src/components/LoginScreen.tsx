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
import { assetUrl } from '../utils/assetUrl.ts';
import { resolveHeroCostumeSprite } from './FlashChrome.tsx';
import { J92Button, J92PokeOrb, J92StageShell } from '../ui/j92/index.tsx';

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

  const activeSlotSummary: SaveSlotSummary | null = serverSlots[selectedIdx] ?? null;
  const activeSlotBusy = busySlotIdx === selectedIdx;

  return (
    <J92StageShell
      title={authUser ? '选择角色' : mode === 'register' ? '注册账号' : '账号登录'}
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
        authUser ? (
          <>
            <span
              className="tabular"
              title={`趣丸号 ${authUser.quwanId} · ${authUser.username}`}
              style={{
                padding: '2.5px 10px',
                fontSize: 11.5,
                fontWeight: 900,
                color: '#FFEBB5',
                background: 'linear-gradient(180deg, #3D160B 0%, #1F0904 100%)',
                border: '1.5px solid #B86228',
                borderRadius: 4,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: 220,
              }}
            >
              趣丸号 {authUser.quwanId} · {authUser.username}
            </span>
            <J92Button
              variant="danger"
              onClick={() => {
                audio.playSfx('click');
                void onLogout();
              }}
              style={{ padding: '3px 10px', fontSize: 12 }}
            >
              退出登录
            </J92Button>
          </>
        ) : (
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
        )
      }
      innerStyle={{
        padding: authUser ? '12px 30px 14px' : '12px 26px 14px',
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
      ) : !authUser ? (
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
      ) : (
        /* ==================== 1:1 2013 已登录：大金圆钮 + 3 张竖版斜角角色立绘卡 ==================== */
        <>
          {showLegacyMigration && legacySaves[0] && (
            <div
              style={{
                padding: '5px 12px',
                borderRadius: 5,
                background: 'linear-gradient(180deg, #4F250E 0%, #2C1206 100%)',
                border: '1.5px solid #D98E32',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 800, color: '#FFE8A3' }}>
                发现之前的角色【{legacySaves[0].save.playerName}】（徽章 {legacySaves[0].save.badges.length}），要带进账号里吗？
              </span>
              <J92Button
                variant="green"
                disabled={migrating}
                onClick={() => void handleMigrateLegacy()}
                style={{ padding: '3px 11px', fontSize: 12 }}
              >
                {migrating ? '导入中...' : '带回角色'}
              </J92Button>
            </div>
          )}

          {/* 上方居中：原版大金色发光圆钮（一键进入或新建当前选中槽位） */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              paddingTop: showLegacyMigration ? 2 : 12,
            }}
          >
            <button
              type="button"
              disabled={activeSlotBusy}
              className="j92-coin-btn"
              style={{ width: showLegacyMigration ? 84 : 104, height: showLegacyMigration ? 84 : 104 }}
              onClick={() => {
                if (activeSlotSummary) void handleEnterSlot(selectedIdx);
                else onCreateNew(selectedIdx, authUser.quwanId);
              }}
              aria-label={activeSlotSummary ? '进入冒险' : '创建新角色'}
              title={activeSlotSummary ? `以「${activeSlotSummary.playerName}」进入冒险` : `在槽位 ${selectedIdx + 1} 创建新角色`}
            >
              <span style={{ fontSize: activeSlotBusy ? 15 : 24, lineHeight: 1 }}>
                {activeSlotBusy ? '进入中' : activeSlotSummary ? '进入' : '新建'}
              </span>
              {!activeSlotBusy && (
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 900,
                    lineHeight: 1,
                    color: '#3B1A02',
                    WebkitTextStroke: '0px transparent',
                    letterSpacing: '0.06em',
                  }}
                >
                  {activeSlotSummary ? '开始冒险' : `槽位 ${selectedIdx + 1}`}
                </span>
              )}
            </button>
            <span style={{ fontSize: 12, fontWeight: 800, color: '#E2BA86' }}>
              {activeSlotSummary
                ? `已选「${activeSlotSummary.playerName}」· ${MAPS[activeSlotSummary.mapId as MapId]?.name ?? activeSlotSummary.mapId}（双击卡片也可直接进入）`
                : `已选空槽位 ${selectedIdx + 1} · 点击上方圆钮或下方卡片创建新角色`}
            </span>
          </div>

          {/* 下方居中：3 张 1:1 2013 竖版斜角立绘角色卡（亮黄选中框 / 暗红精灵球空卡） */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'flex-end',
              gap: 50,
              paddingBottom: 6,
            }}
          >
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

              return (
                <div
                  key={idx}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}
                >
                  <div
                    className={`j92-role-card${summary ? ' is-filled' : ''}${isSelected ? ' is-selected' : ''}`}
                    style={{ height: showLegacyMigration ? 210 : 232 }}
                    onClick={() => {
                      audio.playSfx('click');
                      setSelectedIdx(idx);
                      setConfirmDeleteIdx(null);
                    }}
                    onDoubleClick={() => {
                      if (isConfirming) return;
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
                  >
                    {/* 顶部精简信息条 */}
                    <div
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '0 2px',
                        minHeight: 20,
                      }}
                    >
                      {summary ? (
                        <span
                          className="tabular"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 3,
                            padding: '1px 6px',
                            borderRadius: 3,
                            background: 'rgba(34, 13, 5, 0.78)',
                            border: '1px solid rgba(255, 224, 130, 0.5)',
                            fontSize: 10.5,
                            fontWeight: 900,
                            color: '#FFE88A',
                          }}
                        >
                          {lead ? `Lv.${lead.level}` : `${summary.pearls.toLocaleString()}珠`}
                          <LoginYellowStar filled size={10} />
                          {summary.badgeCount}
                        </span>
                      ) : (
                        <span style={{ fontSize: 10.5, fontWeight: 800, color: '#B0724E' }}>
                          槽位 {idx + 1}
                        </span>
                      )}

                      {summary && !isConfirming && (
                        <button
                          type="button"
                          aria-label={`删除角色 ${summary.playerName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteIdx(idx);
                          }}
                          onDoubleClick={(e) => e.stopPropagation()}
                          style={{
                            padding: '1px 6px',
                            fontSize: 10.5,
                            fontWeight: 800,
                            color: '#FFD7D2',
                            background: 'rgba(116, 22, 14, 0.9)',
                            border: '1px solid #1B0904',
                            borderRadius: 3,
                            cursor: 'pointer',
                          }}
                        >
                          删除
                        </button>
                      )}
                    </div>

                    {summary && heroSprite ? (
                      <>
                        {/* 全身换装主角 + 跟随伙伴剪影（7k7k_v1_01 亮金底竖像！） */}
                        <div
                          style={{
                            position: 'relative',
                            flex: 1,
                            width: '100%',
                            display: 'flex',
                            alignItems: 'flex-end',
                            justifyContent: 'center',
                            paddingBottom: 4,
                            minHeight: 0,
                          }}
                        >
                          <div
                            aria-hidden="true"
                            style={{
                              position: 'absolute',
                              bottom: 2,
                              width: 102,
                              height: 16,
                              borderRadius: '50%',
                              background: isSelected
                                ? 'rgba(110, 68, 12, 0.36)'
                                : 'rgba(12, 4, 2, 0.56)',
                            }}
                          />
                          {leadDisplayId && (
                            <div
                              style={{
                                position: 'relative',
                                zIndex: 1,
                                marginRight: -14,
                                marginBottom: 4,
                                filter: 'drop-shadow(0 2px 2px rgba(0,0,0,0.45))',
                              }}
                            >
                              <LoginSpriteThumb
                                speciesId={leadDisplayId}
                                isShiny={Boolean(lead?.isShiny)}
                                alt={lead?.nickname || getSpecies(leadDisplayId).name}
                                size={64}
                              />
                            </div>
                          )}
                          <img
                            src={heroSprite}
                            alt={summary.playerName}
                            draggable={false}
                            style={{
                              position: 'relative',
                              zIndex: 2,
                              width: 112,
                              height: showLegacyMigration ? 136 : 156,
                              objectFit: 'contain',
                              objectPosition: 'center bottom',
                              filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.42))',
                            }}
                          />
                        </div>

                        <div className="j92-role-nameplate is-filled" title={summary.playerName}>
                          {summary.playerName}
                        </div>
                      </>
                    ) : (
                      <>
                        {/* 空槽位：暗红大精灵球暗纹 */}
                        <div
                          style={{
                            flex: 1,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <J92PokeOrb size={112} variant="watermark" />
                        </div>
                        <button
                          type="button"
                          className="j92-role-nameplate is-empty"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCreateNew(idx, authUser.quwanId);
                          }}
                          style={{ cursor: 'pointer' }}
                        >
                          创建新角色
                        </button>
                      </>
                    )}

                    {/* 内联删除确认浮层 */}
                    {summary && isConfirming && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        style={{
                          position: 'absolute',
                          inset: 4,
                          zIndex: 5,
                          borderRadius: 6,
                          background: 'rgba(20, 6, 3, 0.95)',
                          border: '1.5px solid #F87171',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 10,
                          padding: 12,
                          textAlign: 'center',
                        }}
                      >
                        <div style={{ fontSize: 14, fontWeight: 900, color: '#FFE89E' }}>
                          确认删除？
                        </div>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: '#FFD2C8', lineHeight: 1.4 }}>
                          角色【{summary.playerName}】删除后无法找回
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <J92Button
                            variant="copper"
                            onClick={() => setConfirmDeleteIdx(null)}
                            style={{ padding: '4px 12px', fontSize: 12 }}
                          >
                            取消
                          </J92Button>
                          <J92Button
                            variant="danger"
                            disabled={isBusy}
                            onClick={() => void handleDeleteConfirm(idx)}
                            style={{ padding: '4px 12px', fontSize: 12 }}
                          >
                            {isBusy ? '删除中' : '删除'}
                          </J92Button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 底部细条快捷操作 */}
                  {summary ? (
                    <J92Button
                      variant={isSelected ? 'gold' : 'copper'}
                      disabled={isBusy}
                      onClick={() => void handleEnterSlot(idx)}
                      style={{ width: 136, padding: '3.5px 10px', fontSize: 12 }}
                    >
                      {isBusy ? '正在进入…' : '进入冒险'}
                    </J92Button>
                  ) : (
                    <span style={{ height: 25, display: 'inline-flex', alignItems: 'center', fontSize: 11, color: '#8F6246', fontWeight: 700 }}>
                      空存档槽位
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </J92StageShell>
  );
};
