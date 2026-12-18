/**
 * Clean-Room V2 2.3 Account Login & Registration Screens (`login`, `register`).
 *
 * Uses the sunlit mahogany-gold Grand Trainer Hall (`login_hall_bg`) + configurable
 * 3-Slice `SculptedInput` capsules + symmetrical hand-painted `ActionPlateButton` CTAs.
 * Wired to real `/api/auth/login` & `/api/auth/register` endpoints with draft preservation,
 * double-submit lock, friendly Chinese error recovery, and instant preview guest flow.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { validateUsername, validateQuwanId, validatePassword, type AuthResponse } from '../../../shared/protocol.ts';
import { isApiError, loginAccount, registerAccount } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import {
  OnboardingHallShell,
  SculptedInput,
  SunnyAuthCardFrame,
  SunnyBackButton,
  SunnyChevronAction,
  SunnyOrbButton,
  SunnyPillBadge,
} from './OnboardingChrome.tsx';

export type AuthHallMode = 'login' | 'register';

export interface AuthHallV2Props {
  mode: AuthHallMode;
  /** Shared draft identifier preserved seamlessly when switching login <-> register */
  draftUsername: string;
  onDraftUsernameChange: (next: string) => void;
  /** Optional simulated error string for review / QA preview */
  initialError?: string | null;
  onSwitchMode: (next: AuthHallMode) => void;
  onAuthSuccess: (auth: AuthResponse, remember: boolean) => void;
  onGuestContinue?: () => void;
  onBackToSplash: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

function mapAuthError(err: unknown, mode: AuthHallMode): string {
  if (isApiError(err)) {
    switch (err.code) {
      case 'INVALID_CREDENTIALS':
        return '账号或密码不正确，请核对后重试。';
      case 'USERNAME_TAKEN':
      case 'ACCOUNT_EXISTS':
        return '该账号已被注册，请换一个或直接登录。';
      case 'QUWAN_ID_TAKEN':
        return '该趣丸号已被占用，留空可由系统自动分配靓号。';
      case 'RATE_LIMITED':
        return err.retryAfterSec
          ? `尝试次数过多，请 ${err.retryAfterSec} 秒后再试。`
          : '尝试次数过多，请稍后再试。';
      case 'NETWORK_ERROR':
        return '暂时连不上服务器，请稍后重试。';
      default:
        return err.message || (mode === 'login' ? '登录失败，请稍后重试。' : '注册失败，请稍后重试。');
    }
  }
  return mode === 'login' ? '登录时出现异常，请重试。' : '注册时出现异常，请重试。';
}

export const AuthHallV2: React.FC<AuthHallV2Props> = ({
  mode,
  draftUsername,
  onDraftUsernameChange,
  initialError = null,
  onSwitchMode,
  onAuthSuccess,
  onGuestContinue,
  onBackToSplash,
  onStageReady,
}) => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [preferredQuwanId, setPreferredQuwanId] = useState('');
  const [showCustomQid, setShowCustomQid] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberAccount, setRememberAccount] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);
  const accountInputRef = useRef<HTMLInputElement | null>(null);

  const submitLock = useRef(false);

  // Reset transient error & confirm field when toggling mode (keep username draft!)
  useEffect(() => {
    setErrorMsg(initialError);
    setConfirmPassword('');
    setPreferredQuwanId('');
    setPassword('');
    setShowCustomQid(false);
    setShowPassword(false);
  }, [mode, initialError]);

  useV2EscapeHatch(
    'v2-auth-esc',
    !submitting,
    () => {
      if (mode === 'register') onSwitchMode('login');
      else onBackToSplash();
    },
    42,
  );

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (submitLock.current) return;
      const trimmedAccount = draftUsername.trim();
      const username = validateUsername(trimmedAccount);
      if (!trimmedAccount || (mode === 'register' && !username.ok)) {
        setErrorMsg(mode === 'register' && !username.ok ? username.error : '请输入你的账号或趣丸号。');
        accountInputRef.current?.focus();
        return;
      }
      const pass = validatePassword(password);
      if (!pass.ok) {
        setErrorMsg(pass.error);
        return;
      }
      if (mode === 'register' && password !== confirmPassword) {
        setErrorMsg('两次输入的密码不一致，请核对。');
        return;
      }
      const trimmedQid = showCustomQid ? preferredQuwanId.trim() : '';
      if (trimmedQid && !validateQuwanId(trimmedQid).ok) {
        setErrorMsg('趣丸号为 8 位数字，首位不能是 0。');
        return;
      }
      submitLock.current = true;
      setSubmitting(true);
      setErrorMsg(null);
      try {
        const res = mode === 'login'
          ? await loginAccount({ identifier: trimmedAccount, password })
          : await registerAccount({ username: trimmedAccount, password, preferredQuwanId: trimmedQid || undefined });
        onAuthSuccess(res, mode === 'register' || rememberAccount);
        audio.playSfx(mode === 'login' ? 'coin' : 'badge');
      } catch (err) {
        setErrorMsg(mapAuthError(err, mode));
      } finally {
        submitLock.current = false;
        setSubmitting(false);
      }
    },
    [
      showCustomQid,
      draftUsername,
      password,
      confirmPassword,
      preferredQuwanId,
      mode,
      rememberAccount,
      onAuthSuccess,
    ],
  );

  const passwordToggle = (
    <button
      type="button"
      className="v2-ob-eye-btn"
      onClick={() => setShowPassword((v) => !v)}
      disabled={submitting}
      aria-label={showPassword ? '隐藏密码' : '显示密码'}
    >
      {showPassword ? '隐藏' : '显示'}
    </button>
  );

  return (
    <OnboardingHallShell
      screenId={mode}
      heading={mode === 'login' ? '账号登录' : '注册趣丸号'}
      hideCenterHeading
      onStageReady={onStageReady}
      leftAction={
        <SunnyBackButton
          disabled={submitting}
          label={mode === 'login' ? '返回封面' : '返回登录'}
          onClick={() => {
            try {
              audio.playSfx('click');
            } catch {
              // ignore
            }
            if (mode === 'register') onSwitchMode('login');
            else onBackToSplash();
          }}
          dataTestId="v2-auth-back"
        />
      }
      rightAction={
        mode === 'login' ? (
          <SunnyChevronAction
            label="注册账号"
            disabled={submitting}
            onClick={() => {
              try {
                audio.playSfx('click');
              } catch {
                // ignore
              }
              onSwitchMode('register');
            }}
            dataTestId="v2-auth-go-register"
          />
        ) : undefined
      }
    >
      <div className="v2-ob-auth-split">
        {/* Left Shonen Hero Showcase Stage: Official Logo + Crisp Verbatim V2 Cast + Winged Slogan */}
        <section className="v2-ob-hero-showcase" aria-hidden="true">
          <div className="v2-ob-hero-sunburst" />
          <img
            src={assetUrl('./assets/ui/splash_2013/l4_game_logo.651b3ea4.png')}
            alt=""
            className="v2-ob-hero-logo"
          />
          <div className="v2-ob-v2-squad">
            <span className="v2-ob-squad-shadow v2-ob-squad-shadow--boy" />
            <span className="v2-ob-squad-shadow v2-ob-squad-shadow--girl" />
            <span className="v2-ob-squad-shadow v2-ob-squad-shadow--fire" />
            <span className="v2-ob-squad-shadow v2-ob-squad-shadow--water" />
            <span className="v2-ob-squad-shadow v2-ob-squad-shadow--grass" />
            <img
              src={assetUrl('./assets/v2/onboarding/trainer_girl_v2.png')}
              alt=""
              className="v2-ob-squad-actor v2-ob-squad-actor--girl"
            />
            <img
              src={assetUrl('./assets/v2/onboarding/trainer_boy_v2.png')}
              alt=""
              className="v2-ob-squad-actor v2-ob-squad-actor--boy"
            />
            <img
              src={assetUrl('./assets/sprites/youyalu.png')}
              alt=""
              className="v2-ob-squad-actor v2-ob-squad-actor--grass"
            />
            <img
              src={assetUrl('./assets/sprites/huoxintu.png')}
              alt=""
              className="v2-ob-squad-actor v2-ob-squad-actor--fire"
            />
            <img
              src={assetUrl('./assets/sprites/boboxiong.png')}
              alt=""
              className="v2-ob-squad-actor v2-ob-squad-actor--water"
            />
          </div>
          <div className="v2-ob-hero-banner">
            <img
              src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
              alt=""
              className="v2-ob-hero-banner-bg"
            />
            <span className="v2-ob-hero-banner-text">
              {mode === 'login' ? '热血启程 · 精灵伙伴待命中' : '免费领趣丸号 · 挑选初始伙伴'}
            </span>
          </div>
        </section>

        {/* Right Winged Sunlit Sanctuary Card + Overlapping Golden Sun Orb (3-band 1:1 native aspect!) */}
        <div
          className={`v2-ob-sanctuary-wrap v2-ob-sanctuary-wrap--${mode}${showCustomQid ? ' v2-ob-sanctuary-wrap--qid-open' : ''}`}
        >
          <SunnyAuthCardFrame />

          <form
            id="v2-auth-form"
            className={`v2-ob-auth-form v2-ob-auth-form--${mode}${showCustomQid ? ' v2-ob-auth-form--qid-open' : ''}`}
            onSubmit={handleSubmit}
            noValidate
          >
            <div className="v2-ob-card-header">
              <h1 className="v2-ob-card-title">
                <span className="v2-ob-card-star" aria-hidden="true">✦</span>
                {mode === 'login' ? '账号登录' : '注册趣丸号'}
                <span className="v2-ob-card-star" aria-hidden="true">✦</span>
              </h1>
              <p className="v2-ob-auth-kicker">
                {mode === 'login'
                  ? '输入趣丸号或账号，续写精灵传说'
                  : '一个账号可创建 3 位训练师'}
              </p>
            </div>

            <div className="v2-ob-auth-fields">
              <SculptedInput
                id={`v2-auth-account-${mode}`}
                label={mode === 'login' ? '账号 / 趣丸号' : '训练师账号'}
                helperText={mode === 'register' ? '3~24 个字符' : undefined}
                labelSurface="card"
                value={draftUsername}
                onChange={onDraftUsernameChange}
                placeholder={mode === 'login' ? '输入账号或趣丸号' : '例如：星焰少年'}
                autoComplete="username"
                maxLength={24}
                disabled={submitting}
                error={Boolean(errorMsg && !validateUsername(draftUsername).ok)}
                inputRef={accountInputRef}
                name="username"
                dataTestId="v2-auth-username"
              />

              <SculptedInput
                id={`v2-auth-pass-${mode}`}
                label={mode === 'login' ? '登录密码' : '设置密码'}
                helperText={mode === 'register' ? '至少 6 位' : undefined}
                labelSurface="card"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={setPassword}
                placeholder="输入密码（至少 6 位）"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                maxLength={128}
                disabled={submitting}
                error={Boolean(errorMsg && password.length < 6)}
                trailingAction={passwordToggle}
                name="password"
                dataTestId="v2-auth-password"
              />

              {mode === 'register' && (
                <SculptedInput
                  id="v2-auth-pass-confirm"
                  label="确认密码"
                  labelSurface="card"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  placeholder="再次输入密码"
                  autoComplete="new-password"
                  maxLength={128}
                  disabled={submitting}
                  error={Boolean(confirmPassword && confirmPassword !== password)}
                  name="confirmPassword"
                  dataTestId="v2-auth-confirm"
                />
              )}

              {mode === 'register' && showCustomQid && (
                <SculptedInput
                  id="v2-auth-qid"
                  label="自选趣丸号（选填）"
                  helperText="8 位数字"
                  labelSurface="card"
                  value={preferredQuwanId}
                  onChange={(v) => setPreferredQuwanId(v.replace(/\D/g, '').slice(0, 8))}
                  placeholder="留空自动分配靓号"
                  maxLength={8}
                  disabled={submitting}
                  dataTestId="v2-auth-qid"
                />
              )}
            </div>

            {mode === 'login' ? (
              <div className="v2-ob-auth-options">
                <label className="v2-ob-check-label">
                  <input
                    type="checkbox"
                    className="v2-ob-check-input"
                    checked={rememberAccount}
                    onChange={(e) => setRememberAccount(e.target.checked)}
                    disabled={submitting}
                  />
                  <span>记住账号</span>
                </label>

                {onGuestContinue && (
                  <button
                    type="button"
                    className="v2-ob-pill-link"
                    onClick={onGuestContinue}
                    disabled={submitting}
                    data-testid="v2-auth-guest"
                  >
                    <SunnyPillBadge className="v2-ob-pill-link-badge">免登录看选角</SunnyPillBadge>
                  </button>
                )}
              </div>
            ) : (
              <div className="v2-ob-auth-options v2-ob-auth-options--center">
                <button
                  type="button"
                  className="v2-ob-pill-link"
                  onClick={() => setShowCustomQid((v) => !v)}
                  disabled={submitting}
                  data-testid="v2-auth-toggle-qid"
                >
                  <SunnyPillBadge className="v2-ob-pill-link-badge">
                    {showCustomQid ? '收起自选趣丸号（自动分配）' : '＋ 自选专属趣丸号（选填）'}
                  </SunnyPillBadge>
                </button>
              </div>
            )}

            <div className="v2-ob-feedback-slot" aria-live="assertive">
              {errorMsg && (
                <p className="v2-ob-error-line" data-testid="v2-auth-error">
                  {errorMsg}
                </p>
              )}
            </div>
          </form>

          {/* Radiant Circular Golden Sun Orb nested right inside the bottom cradle arch */}
          <div className="v2-ob-sanctuary-orb-dock">
            <SunnyOrbButton
              label={
                submitting
                  ? mode === 'login'
                    ? '验证中'
                    : '创建中'
                  : mode === 'login'
                    ? '登录'
                    : '注册'
              }
              disabled={submitting}
              aria-label={mode === 'login' ? '登录账号' : '确认注册'}
              form="v2-auth-form"
              dataTestId="v2-auth-submit"
            />
          </div>
        </div>
      </div>
    </OnboardingHallShell>
  );
};

export default AuthHallV2;
