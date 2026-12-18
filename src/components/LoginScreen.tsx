import React, { useState } from 'react';
import type { AuthUser, SaveSlotSummary, SaveSlotsTuple } from '../../shared/protocol.ts';
import type { SaveStore } from '../engine/save.ts';
import { trackEvent } from '../engine/telemetry.ts';
import { resolveHeroCostumeSprite } from './FlashChrome.tsx';
import { LazyModalLoadingOverlay } from './InlineSpinner.tsx';
import { lazyEntry, rememberPortrait } from './entryV2.ts';

const AuthHallV2 = lazyEntry(() => import('../v2/onboarding/AuthHallV2.tsx'), m => m.AuthHallV2, '正在打开登录大厅');
const CharSelectV2 = lazyEntry(() => import('../v2/onboarding/CharSelectV2.tsx'), m => m.CharSelectV2, '正在打开角色大厅');

export interface LoginScreenProps {
  authUser: AuthUser | null;
  authLoading?: boolean;
  initialMode?: 'login' | 'register';
  serverSlots: SaveSlotsTuple;
  cachedStore: SaveStore;
  onAuthSuccess: (user: AuthUser, slots: SaveSlotsTuple) => void;
  onLogout: () => Promise<void> | void;
  onSelectSlot: (slotIndex: 0 | 1 | 2) => Promise<void> | void;
  onCreateNew: (slotIndex: 0 | 1 | 2, quwanId: string) => void;
  onDeleteSlot: (slot: SaveSlotSummary) => Promise<void> | void;
  onBack: () => void;
}

const REMEMBERED_ID_KEY = 'snjlw_remembered_account';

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

export const LoginScreen: React.FC<LoginScreenProps> = ({
  authUser,
  authLoading = false,
  initialMode = 'login',
  serverSlots,
  cachedStore,
  onAuthSuccess,
  onLogout,
  onSelectSlot,
  onCreateNew,
  onDeleteSlot,
  onBack,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [draftUsername, setDraftUsername] = useState(() =>
    !authUser && initialMode === 'login' ? readRememberedIdentifier() : '',
  );

  if (authLoading) return <LazyModalLoadingOverlay label="正在读取云端角色" delayMs={0} />;
  if (!authUser) {
    return (
      <AuthHallV2
        mode={mode}
        draftUsername={draftUsername}
        onDraftUsernameChange={setDraftUsername}
        initialError={null}
        onSwitchMode={setMode}
        onBackToSplash={onBack}
        onAuthSuccess={({ user, slots }, remember) => {
          trackEvent(mode === 'login' ? 'login_ok' : 'register_ok');
          writeRememberedIdentifier(remember ? user.username : null);
          setDraftUsername('');
          setMode('login');
          onAuthSuccess(user, slots);
        }}
      />
    );
  }

  return (
    <CharSelectV2
      key={authUser.id}
      accountLabel={authUser.displayName || authUser.username}
      quwanId={authUser.quwanId}
      slots={serverSlots}
      preferredSlot={cachedStore.lastSlotIndex}
      authenticated={Boolean(authUser)}
      loadingSlots={authLoading}
      resolveCostume={resolveHeroCostumeSprite}
      onEnterSlot={async (slot) => {
        rememberPortrait(slot);
        try {
          await onSelectSlot(slot.slotIndex);
        } catch (err) {
          rememberPortrait();
          throw err;
        }
      }}
      onCreateNew={(idx) => {
        rememberPortrait();
        onCreateNew(idx, authUser.quwanId);
      }}
      onDeleteSlot={onDeleteSlot}
      onSwitchAccount={async () => {
        rememberPortrait();
        setDraftUsername('');
        setMode('login');
        await onLogout();
      }}
      onBack={() => {
        rememberPortrait();
        onBack();
      }}
    />
  );
};
