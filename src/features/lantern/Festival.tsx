import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Music2,
  RefreshCw,
  Shield,
  Users,
  Compass,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { SaveSlot } from '../../data/types.ts';
import { getSpecies } from '../../data/sprites.ts';
import { audio } from '../../engine/audio.ts';
import { finishFestivalPlay, type ApiError, type AuthoritativeActionBridge } from '../../engine/api.ts';
import {
  FESTIVAL_EVOLUTION,
  FESTIVAL_REWARD,
  festivalProgress,
  STREET_NAMES,
  STREETS,
  streetOpen,
  scoreSong,
  scoreWatch,
  type FestivalPlay,
  type FestivalResult,
  type Street,
} from '../../../shared/festival.ts';
import { type Lamp } from '../../../shared/lanternGame.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../../v2/runtime/interactionGuards.ts';
import {
  BACKDROPS,
  Friend,
  LanternRow,
  portraitOf,
  ReadyStreet,
  Silk,
  Storm,
  type Portrait,
} from './FestivalArt.tsx';
import { FestivalSky, type Spark } from './FestivalSky.tsx';
import { Echo, SoloWatch, TUNE_RULES, type Mood } from './Play.tsx';
import { Score } from './Score.tsx';
import { Duet } from './Duet.tsx';
import { Finale } from './Finale.tsx';
import { Stars } from './Stars.tsx';
import { TrailBook } from './TrailBook.tsx';
import type { Invitation } from './trail.ts';
import { TakePhoto } from './Postcard.tsx';
import './festival.css';

interface Props {
  save: SaveSlot;
  canTravel: boolean;
  onMeet: (invite: Invitation) => void;
  version?: number;
  onSessionError: (error: ApiError) => void;
  bridge: AuthoritativeActionBridge;
  muted: boolean;
  onToggleMute: () => void;
  onClose: () => void;
}
type View =
  | 'score'
  | 'encore'
  | 'trail'
  | 'street'
  | 'echo'
  | 'watch'
  | 'watchIntro'
  | 'duet'
  | 'album'
  | 'win'
  | 'loss'
  | 'pending'
  | 'error';
const host: Portrait = { speciesId: FESTIVAL_REWARD, isShiny: false };
const greeting = [
  '阿嚏！我把街上的灯吹灭了。跟着灯光敲一敲，把藏起来的电咩咩引出来吧。',
  '萤火虫把灯谱藏进了倒影。咱们从最后一盏开始敲。',
  '摘星台的星星和月亮换了位。星灯敲月，月灯敲星，叶灯照旧。',
];
const plusOne = (variation: number) => (variation + 137 + Math.floor(Math.random() * 9001)) % 10000;

export function Festival({
  save,
  version,
  onSessionError,
  bridge,
  muted,
  onToggleMute,
  onClose,
  canTravel,
  onMeet,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const book = festivalProgress(save);
  const [view, setView] = useState<View>('street');
  const [street, setStreet] = useState<Street>(0);
  const [variation, setVariation] = useState(0);
  const [mood, setMood] = useState<Mood>(0);
  const [spark, setSpark] = useState<Spark | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [petUid, setPetUid] = useState(save.followUid);
  const partner = save.party.find((p) => p.uid === petUid) ?? save.party[0];
  const [performed, setPerformed] = useState<FestivalPlay | null>(null);
  const [receipt, setReceipt] = useState<FestivalResult | null>(null);
  const settling = useRef(false);
  const [photoPending, setPhotoPending] = useState(false);
  // A photo write returns the whole save. Keep the same synchronous guard
  // as a score receipt until that snapshot has been applied or rejected.
  const onPhotoPending = (pending: boolean) => {
    settling.current = pending;
    setPhotoPending(pending);
  };
  const beforeRun = useRef<SaveSlot | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const earned = book.songs[street] > 0;
  const canWatch = book.songs[0] > 0;
  const nextStreet = street === 0 ? 1 : street === 1 ? 2 : null;
  const available = STREETS.filter((i) => streetOpen(book, i));
  const act = partner ? portraitOf(partner) : host;
  const ownedSheep = [...save.party, ...save.storage].find(
    (p) => p.speciesId === FESTIVAL_REWARD || p.speciesId === FESTIVAL_EVOLUTION,
  );
  const sheep = ownedSheep ? portraitOf(ownedSheep) : host;
  const isDuet = view === 'duet';
  const showMenu = view === 'street';
  const success = view === 'win';
  const song = view === 'echo';
  const showActors = view !== 'encore' && !isDuet && !choosing && view !== 'album' && view !== 'trail';
  const sound = useCallback((lamp: Lamp) => {
    audio.playChime(lamp);
    setSpark((s) => ({ lamp, serial: (s?.serial ?? 0) + 1 }));
  }, []);
  const home = useCallback(() => {
    if (settling.current) return;
    setChoosing(false);
    setMood(0);
    setView('street');
    setSpark(null);
  }, []);
  const close = () => {
    // Pending play and retry screens both go through the guarded home action.
    if (view === 'encore') setView('win');
    else if (choosing) setChoosing(false);
    else if (showMenu) onClose();
    else home();
  };
  useV2FocusTrap(root, true);
  useV2EscapeHatch('island-festival', true, close, 84);
  const visit = (i: Street) => {
    if (!streetOpen(book, i)) return;
    home();
    setStreet(i);
    setVariation(0);
    audio.playSfx('pageFlip');
  };
  const start = (mode: 'echo' | 'watch', again = false) => {
    if (again) setVariation(plusOne);
    else setVariation(mode === 'watch' || earned ? plusOne(0) : 0);
    setView(mode);
    setMood(0);
    setSpark(null);
  };
  // A successful HTTP response may never reach this tab. When the player
  // takes the latest server slot, recover only a provable change from it.
  useEffect(() => {
    const before = beforeRun.current;
    if (
      view !== 'error' ||
      !performed ||
      !before ||
      before.slotIndex !== save.slotIndex ||
      before.createdAt !== save.createdAt ||
      before.quwanId !== save.quwanId
    )
      return;
    const a = festivalProgress(before),
      b = festivalProgress(save);
    const oldBest = performed.kind === 'song' ? a.songs[performed.street] : a.watch;
    const best = performed.kind === 'song' ? b.songs[performed.street] : b.watch;
    const stars = performed.kind === 'song' ? scoreSong(performed) : scoreWatch(performed);
    const buddy = before.party.find((p) => p.uid === performed.petUid);
    if (!buddy || best < stars || !b.companions.includes(buddy.speciesId)) return;
    const newPortrait = !a.companions.includes(buddy.speciesId);
    if (!newPortrait && best <= oldBest) return;
    const recovered: FestivalResult = { first: oldBest === 0, best, stars, newPortrait };
    if (performed.kind === 'song' && performed.street === 0 && recovered.first) {
      const existing = [...before.party, ...before.storage];
      const isNew = (p: SaveSlot['party'][number]) =>
        p.speciesId === FESTIVAL_REWARD &&
        p.caughtMap === '春雷市 · 风铃街' &&
        !existing.some((old) => old.uid === p.uid);
      if (save.party.some(isNew)) recovered.joined = 'party';
      else if (save.storage.some(isNew)) recovered.joined = 'storage';
      else if (!existing.some((p) => p.speciesId === FESTIVAL_REWARD || p.speciesId === FESTIVAL_EVOLUTION))
        return;
    }
    beforeRun.current = null;
    setReceipt(recovered);
    setView('win');
    setMood(3);
  }, [view, save, performed]);

  const finish = async (play: FestivalPlay) => {
    if (settling.current) return;
    if (view !== 'error') beforeRun.current = save;
    settling.current = true;
    setPerformed(play);
    setView('pending');
    try {
      const r = await bridge.run((slot) => finishFestivalPlay(slot, play));
      if (!live.current) return;
      if (!r) {
        setView('error');
        return;
      }
      beforeRun.current = null;
      setReceipt(r.result);
      const celebrate =
        play.kind === 'song' &&
        r.result.first &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      setView(celebrate ? 'encore' : 'win');
      setMood(3);
      if (!celebrate) audio.playSfx('victoryFanfare');
    } finally {
      settling.current = false;
    }
  };
  const common = { petUid: partner?.uid ?? '', variation, onEnd: finish, sound, mood: setMood };
  const headline = !earned && street === 0 ? '春雷市停电了' : STREET_NAMES[street];
  const totalStars = book.songs.reduce((v, n) => v + n, 0) + book.watch;
  const fallback = !partner || !bridge.enabled;
  const currentPetName = partner ? getSpecies(partner.speciesId).name : '';
  const partnerOfSheep = save.party.find((p) => p.uid !== partner?.uid);
  const pair: [Portrait, Portrait] = [
    act,
    act.speciesId === sheep.speciesId && partnerOfSheep ? portraitOf(partnerOfSheep) : sheep,
  ];

  return (
    <div
      ref={root}
      className="lf-world"
      role="dialog"
      aria-modal="true"
      aria-label="春雷灯会"
      data-lantern-view={view}
      data-street={street}
    >
      <ReadyStreet key={street} street={street} onClose={onClose}>
        <div className="lf-setting" style={{ backgroundImage: 'url(' + BACKDROPS[street] + ')' }} />
        <div className="lf-dusk" data-dark={!earned && view !== 'win'} />
        <FestivalSky
          street={street}
          bright={success || view === 'encore' || (!song && earned && showMenu)}
          spark={spark}
        />
        <header className="lf-head">
          <div className="lf-head-left">
            <button
              className="lf-link"
              onClick={close}
              disabled={view === 'pending' || photoPending}
              hidden={view === 'encore'}
            >
              {showMenu && !choosing ? (
                <>
                  <X />
                  回到岛上
                </>
              ) : (
                <>
                  <ArrowLeft />
                  {choosing ? '收起' : isDuet ? '暂离' : '回街口'}
                </>
              )}
            </button>
            {showMenu && !choosing && (
              <button className="lf-link" onClick={() => setView('score')}>
                <Music2 />
                风铃谱
              </button>
            )}
          </div>
          <div className="lf-head-right">
            {showMenu && !choosing && canWatch && (
              <button className="lf-link" onClick={() => setView('trail')}>
                <Compass />
                灯下寻伴
              </button>
            )}
            {showMenu && !choosing && (
              <button className="lf-link" onClick={() => setView('album')}>
                <BookOpen />
                灯会手册
              </button>
            )}
            <button className="lf-icon" aria-label={muted ? '打开声音' : '关闭声音'} onClick={onToggleMute}>
              {muted ? <VolumeX /> : <Volume2 />}
            </button>
          </div>
        </header>
        {showActors && (
          <>
            <div className="lf-actor lf-player">
              <Friend pet={act} height={showMenu || success ? 179 : 154} />
              {showMenu ? (
                <button className="lf-label" onClick={() => setChoosing(true)}>
                  <RefreshCw />
                  {currentPetName}
                </button>
              ) : (
                <b>{currentPetName}</b>
              )}
            </div>
            <div className="lf-actor lf-visitor">
              {view === 'watch' ||
              view === 'watchIntro' ||
              (view === 'win' && performed?.kind === 'song' && street === 0) ? (
                <>
                  <Friend pet={sheep} height={159} right />
                  <b>{getSpecies(sheep.speciesId).name}</b>
                </>
              ) : (
                <>
                  <Storm pose={mood} />
                  <b>雷云咕噜</b>
                </>
              )}
            </div>
          </>
        )}
        {fallback ? (
          <div className="lf-panel">
            <h2>还没找到随身伙伴</h2>
            <button className="lf-action" onClick={onClose}>
              回到岛上
            </button>
          </div>
        ) : (
          <>
            {showMenu && !choosing && (
              <>
                <div className="lf-title">
                  <h2>{headline}</h2>
                  <span>
                    {STREET_NAMES[street]}　{['跟着回声敲', '听一首倒着的歌', '交换星星和月亮'][street]}
                  </span>
                </div>
                <LanternRow
                  onPick={(i) => {
                    sound(i);
                    setMood(([0, 3, 2] as const)[i]);
                  }}
                  disabled={false}
                  lit={spark?.lamp}
                />
                {available.length > 1 && (
                  <nav className="lf-streets" aria-label="选一处灯景">
                    {available.map((i) => (
                      <button key={i} aria-pressed={i === street} onClick={() => visit(i)}>
                        {STREET_NAMES[i]}
                        <Stars count={book.songs[i]} />
                      </button>
                    ))}
                  </nav>
                )}
                <div className="lf-invitation">
                  <p>
                    {earned
                      ? street === 0
                        ? '带电咩咩或静电羚羊回春雷市，看看街灯会怎样回应你的脚步。'
                        : '换个搭档，或试试一段新的灯谱。'
                      : greeting[street]}
                  </p>
                </div>
                <div className="lf-actions lf-menu">
                  <button className="lf-action lf-secondary" onClick={() => setView('duet')}>
                    <Users />
                    双人守灯
                  </button>
                  <button className="lf-action" data-v2-autofocus="true" onClick={() => start('echo')}>
                    <Music2 />
                    {earned ? '换首灯谱' : '点亮' + STREET_NAMES[street]}
                  </button>
                  {canWatch ? (
                    <button className="lf-action lf-secondary" onClick={() => setView('watchIntro')}>
                      <Shield />
                      守灯挑战
                    </button>
                  ) : (
                    <button className="lf-action lf-secondary" onClick={() => setChoosing(true)}>
                      <RefreshCw />
                      换个搭档
                    </button>
                  )}
                </div>
              </>
            )}
            {view === 'encore' && <Finale street={street} pair={pair} onDone={() => setView('win')} />}
            {view === 'trail' && (
              <TrailBook
                save={save}
                progress={book}
                street={street}
                canTravel={canTravel}
                onMeet={onMeet}
                back={home}
              />
            )}
            {song && <Echo street={street} {...common} />}
            {view === 'watchIntro' && (
              <div className="lf-panel">
                <h2>咕噜的守灯挑战</h2>
                <p>一阵风能吹灭一格灯火。电咩咩守住起风的灯，你来补亮另外两盏。</p>
                <p>两人点同一盏，只亮一格。五个回合内填满九格就赢，三回合完成可得三颗星。</p>
                <button className="lf-action" onClick={() => start('watch')}>
                  <Shield />
                  开始守灯
                </button>
              </div>
            )}
            {view === 'watch' && <SoloWatch {...common} onLoss={() => setView('loss')} />}
            {view === 'score' && <Score onBack={home} sound={sound} mood={setMood} />}
            {isDuet && (
              <Duet
                photo={book.photo}
                bridge={bridge}
                onPhotoPending={onPhotoPending}
                onSessionError={onSessionError}
                slotIndex={save.slotIndex}
                version={version}
                uid={partner.uid}
                companion={act}
                back={home}
                sound={sound}
                street={street}
                selectPet={() => setChoosing(true)}
              />
            )}
            {view === 'pending' && (
              <div className="lf-panel" role="status">
                <h2>正在收好这串灯火…</h2>
                <p>等伙伴把灯会手册盖好章。</p>
              </div>
            )}
            {view === 'error' && performed && (
              <div className="lf-panel">
                <h2>灯会手册还没盖好章</h2>
                <p>网络恢复后再试，已经结伴的精灵不会重复加入。</p>
                <button
                  className="lf-action"
                  onClick={() => void finish(performed)}
                >
                  再试一次
                </button>
              </div>
            )}
            {view === 'loss' && (
              <div className="lf-panel">
                <h2>咕噜又打了个喷嚏！</h2>
                <p>别和电咩咩挤在一起。下次试试点剩下两盏里更暗的那一盏。</p>
                <button className="lf-action" onClick={() => start('watch', true)}>
                  再守一次
                </button>
              </div>
            )}
            {success && receipt && performed && (
              <div className="lf-panel lf-complete" data-completed={performed.kind}>
                <Stars count={receipt.stars} />
                <h2>
                  {performed.kind === 'watch' ? '守住了九格灯火！' : STREET_NAMES[street] + '亮起来了！'}
                </h2>
                <p>
                  {receipt.joined === 'party'
                    ? '电咩咩加入了随身队伍。带它去春雷市，走过的街灯会一盏盏亮起来。'
                    : receipt.joined === 'storage'
                      ? '随身队伍满了。电咩咩已经在精灵仓库等你。'
                      : performed.kind === 'song' && street === 0 && receipt.first
                        ? '老朋友认出了风铃的声音，开心地蹭了蹭你。'
                        : receipt.newPortrait
                          ? currentPetName + '在灯会手册里留下了脚印。'
                          : '本次获得 ' + receipt.stars + ' 颗星，最好记录是 ' + receipt.best + ' 颗星。'}
                </p>
                {performed.kind === 'song' && receipt.first && nextStreet !== null && (
                  <p>通往{STREET_NAMES[nextStreet]}的路也亮了。</p>
                )}
                {performed.kind === 'song' && receipt.first && street === 2 && (
                  <p>三条街都亮了！回到春雷市，咕噜会跟着你一起走。</p>
                )}
                <div className="lf-actions">
                  <TakePhoto
                    street={street}
                    pair={pair}
                    caption={performed.kind === 'watch' ? '守灯之夜' : '灯下初见'}
                  />
                  {performed.kind === 'song' && nextStreet !== null && book.songs[nextStreet] === 0 ? (
                    <button className="lf-action" onClick={() => visit(nextStreet)}>
                      去{STREET_NAMES[nextStreet]}
                      <ChevronRight />
                    </button>
                  ) : (
                    <button
                      className="lf-action"
                      onClick={() => start(performed.kind === 'song' ? 'echo' : 'watch', true)}
                    >
                      再来一局
                    </button>
                  )}
                </div>
                <div className="lf-actions">
                  <button className="lf-plain" onClick={() => setView('trail')}>
                    寻找灯下伙伴
                  </button>
                  <button className="lf-plain" onClick={() => setView('album')}>
                    看看灯会手册
                  </button>
                </div>
              </div>
            )}
            {view === 'album' && (
              <div className="lf-panel lf-book">
                <h2>灯会手册</h2>
                <p>
                  点亮 {book.songs.filter(Boolean).length} 处街景　·　星光 {totalStars} / 12　·　
                  {book.companions.length} 种伙伴留下脚印
                </p>
                <div className="lf-pages">
                  {STREETS.map((i) => {
                    const ok = streetOpen(book, i);
                    return (
                      <button
                        key={i}
                        data-open={ok}
                        aria-disabled={!ok}
                        onClick={() => visit(i)}
                      >
                        <span
                          className="lf-scene-thumb"
                          style={{ backgroundImage: 'url(' + BACKDROPS[i] + ')' }}
                        >
                          <Silk lamp={i} />
                        </span>
                        <b>{STREET_NAMES[i]}</b>
                        <Stars count={book.songs[i]} />
                        <span>{ok ? TUNE_RULES[i] : '先点亮' + STREET_NAMES[i - 1]}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="lf-book-bottom">
                  <div>
                    <b>守灯挑战</b> <Stars count={book.watch} />
                  </div>
                  <div>{book.songs[2] ? '雷云咕噜会在春雷市迎接你' : '点亮摘星台，咕噜就来春雷市找你'}</div>
                </div>
                <div className="lf-footprints">
                  {book.companions.length === 0
                    ? '和不同种类的伙伴完成灯谱或守灯，就能留下脚印。'
                    : book.companions.map((id) => (
                        <span key={id}>
                          <Check />
                          {getSpecies(id).name}
                        </span>
                      ))}
                </div>
                <div className="lf-actions">
                  {canWatch && <TakePhoto street={street} pair={pair} caption="灯会纪念" />}
                  {canWatch && (
                    <button className="lf-action lf-secondary" onClick={() => setView('trail')}>
                      <Compass />
                      灯下寻伴
                    </button>
                  )}
                  <button className="lf-action" onClick={home}>
                    <ChevronLeft />
                    回街口
                  </button>
                </div>
              </div>
            )}
            {choosing && (
              <div className="lf-panel lf-pick">
                <h2>今晚带谁去逛灯会？</h2>
                <div className="lf-pick-grid">
                  {save.party.map((p) => (
                    <button
                      key={p.uid}
                      aria-pressed={p.uid === partner.uid}
                      onClick={() => {
                        audio.playSfx('click');
                        setPetUid(p.uid);
                        setChoosing(false);
                      }}
                    >
                      <Friend pet={portraitOf(p)} height={96} />
                      <b>{getSpecies(p.speciesId).name}</b>
                      <span>{book.companions.includes(p.speciesId) ? '留下过脚印' : '第一次来'}</span>
                    </button>
                  ))}
                </div>
                <p>
                  <CircleHelp size={19} /> 只换灯会搭档，队伍里的出场顺序不会变。
                </p>
                <button className="lf-action lf-secondary" onClick={() => setChoosing(false)}>
                  先不换
                </button>
              </div>
            )}
          </>
        )}
      </ReadyStreet>
    </div>
  );
}
