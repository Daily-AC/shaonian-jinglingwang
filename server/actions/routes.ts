import type http from 'node:http';
import { isLamp } from '../../shared/lanternGame.ts';
import { isFestivalPlay, type FestivalPhoto } from '../../shared/festival.ts';
import zlib from 'node:zlib';
import type { HuntKind, StatKey } from '../../src/data/types.ts';
import {
  parseSlotIndex,
  type AuthUser,
  type AuthoritativeActionRequestBase,
} from '../../shared/protocol.ts';
import {
  ActionError,
  ActionVersionConflictError,
  type AuthoritativeActionsEngine,
} from './engine.ts';

const DEFAULT_MAX_BODY_BYTES = 32 * 1024;

export type ActionsJsonSender = (
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string | string[]>,
) => void;

export interface ActionsRouteDeps {
  winningPair: (
    request: http.IncomingMessage,
    userId: number,
    slotIndex: 0 | 1 | 2,
    version: number,
    gameId: string,
  ) => FestivalPhoto['pair'] | null;
  engine: AuthoritativeActionsEngine;
  /**
   * Authenticates the incoming request and returns the active `AuthUser`.
   * If unauthenticated or replaced, writes the `401` response and returns `null`.
   */
  requireAuthUser: (req: http.IncomingMessage, res: http.ServerResponse) => AuthUser | null;
  recheckAuthUser?: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    initialUserId: number,
  ) => AuthUser | null;
  getSessionTokenHash?: (req: http.IncomingMessage) => string | undefined;
  sendJson?: ActionsJsonSender;
  maxBodyBytes?: number;
}

class ActionPayloadTooLargeError extends Error {
  constructor() {
    super('PAYLOAD_TOO_LARGE');
  }
}

class ActionInvalidJsonError extends Error {
  constructor() {
    super('INVALID_JSON');
  }
}

function defaultSendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string | string[]> = {},
): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonObjectBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const contentLengthHeader = req.headers['content-length'];
  if (typeof contentLengthHeader === 'string') {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      throw new ActionPayloadTooLargeError();
    }
  }

  const contentEncoding = String(req.headers['content-encoding'] ?? 'identity')
    .trim()
    .toLowerCase();
  if (contentEncoding !== 'identity' && contentEncoding !== 'gzip') {
    req.resume();
    throw new ActionInvalidJsonError();
  }

  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      reject(err);
    };

    const onData = (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      total += buf.byteLength;
      if (total > maxBytes) {
        req.pause();
        fail(new ActionPayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      let raw = Buffer.concat(chunks);
      if (contentEncoding === 'gzip') {
        try {
          raw = zlib.gunzipSync(raw, { maxOutputLength: maxBytes });
        } catch (err) {
          const isTooLarge =
            err instanceof RangeError ||
            (err as NodeJS.ErrnoException | null)?.code === 'ERR_BUFFER_TOO_LARGE';
          reject(isTooLarge ? new ActionPayloadTooLargeError() : new ActionInvalidJsonError());
          return;
        }
      }

      const text = raw.toString('utf8').trim();
      if (!text) {
        reject(new ActionInvalidJsonError());
        return;
      }

      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          reject(new ActionInvalidJsonError());
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new ActionInvalidJsonError());
      }
    };

    const onError = (err: Error) => {
      fail(err);
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

function parseBaseRequest(body: Record<string, unknown>): AuthoritativeActionRequestBase {
  const slotIndex = parseSlotIndex(body.slotIndex);
  if (slotIndex === null) {
    throw new ActionError(400, 'INVALID_SLOT', '请选择正确的冒险存档槽位哦！');
  }

  let expectedVersion: number | undefined;
  if (body.expectedVersion !== undefined && body.expectedVersion !== null) {
    if (
      typeof body.expectedVersion !== 'number' ||
      !Number.isInteger(body.expectedVersion) ||
      body.expectedVersion < 0
    ) {
      throw new ActionError(400, 'INVALID_EXPECTED_VERSION', '进度版本号不太对劲，请刷新后再试哦！');
    }
    expectedVersion = body.expectedVersion;
  }

  return { slotIndex, expectedVersion };
}

function parseOptionalBoolean(raw: unknown, fieldLabel: string): boolean | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'boolean') {
    throw new ActionError(400, 'INVALID_REQUEST', `${fieldLabel}的格式不太正确哦！`);
  }
  return raw;
}

function parseOptionalString(raw: unknown, fieldLabel: string): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new ActionError(400, 'INVALID_REQUEST', `${fieldLabel}的格式不太正确哦！`);
  }
  return raw;
}

function parseOptionalNumber(raw: unknown, fieldLabel: string): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new ActionError(400, 'INVALID_REQUEST', `${fieldLabel}必须是数字哦！`);
  }
  return raw;
}

function sendActionError(
  sendJson: ActionsJsonSender,
  res: http.ServerResponse,
  err: unknown,
): void {
  if (err instanceof ActionPayloadTooLargeError) {
    sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE', message: '发送的内容太大啦，请稍后再试哦！' });
    return;
  }
  if (err instanceof ActionInvalidJsonError) {
    sendJson(res, 400, { error: 'INVALID_JSON', message: '请求内容不太对劲，请再试一次哦！' });
    return;
  }
  if (err instanceof ActionVersionConflictError) {
    sendJson(res, 409, err.conflict);
    return;
  }
  if (err instanceof ActionError) {
    sendJson(res, err.status, {
      error: err.code,
      message: err.message,
      ...(err.extra ?? {}),
    });
    return;
  }
  sendJson(res, 500, {
    error: 'INTERNAL_ERROR',
    message: '趣丸岛刚刚开了一点小差，请稍后再试哦！',
  });
}

import { sanitizeMapId } from '../../shared/protocol.ts';
const ACTION_PATHS: ReadonlySet<string> = new Set([
  '/api/actions/festival/play',
  '/api/actions/festival/photo',
  '/api/actions/shop/buy-item',
  '/api/actions/shop/buy-costume',
  '/api/actions/shop/stamp-draw',
  '/api/actions/gacha/summon-roll',
  '/api/actions/gacha/summon-catch',
  '/api/actions/gacha/hunt-draw',
  '/api/actions/gacha/egg-shop',
  '/api/actions/gacha/dragon-orb',
  '/api/actions/gacha/constellation-draw',
  '/api/actions/gacha/flip-card',
  '/api/actions/pet/iv-wash',
  '/api/actions/pet/nature-roll',
  '/api/actions/pet/nature-upgrade',
  '/api/actions/pet/ev-allocate',
  '/api/actions/island',
  '/api/actions/pet/mega-evolve',
  '/api/actions/event/claim-nianshou',
]);

export type ActionsRouteHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
) => Promise<boolean>;

/**
 * Creates the authenticated HTTP route dispatcher for authoritative
 * economy, gacha RNG, and pet upgrade actions (`/api/actions/*`).
 *
 * Returns `true` if `pathname` matched an action route (response written), `false` otherwise.
 */
export function createActionsRouteHandler(deps: ActionsRouteDeps): ActionsRouteHandler {
  const { engine, requireAuthUser } = deps;
  const sendJson = deps.sendJson ?? defaultSendJson;
  const maxBodyBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  return async (req, res, pathname): Promise<boolean> => {
    if (!ACTION_PATHS.has(pathname)) {
      return false;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    if (method !== 'POST') {
      sendJson(
        res,
        405,
        { error: 'METHOD_NOT_ALLOWED', message: '不支持这种请求方式哦！' },
        { Allow: 'POST' },
      );
      return true;
    }

    const user = requireAuthUser(req, res);
    if (!user) {
      return true;
    }

    try {
      const body = await readJsonObjectBody(req, maxBodyBytes);
      // Re-verify session after body upload so a session invalidated mid-upload cannot mutate saves.
      const activeUser = deps.recheckAuthUser
        ? deps.recheckAuthUser(req, res, user.id)
        : requireAuthUser(req, res);
      if (!activeUser) return true;
      if (activeUser.id !== user.id) {
        sendJson(res, 401, {
          error: 'SESSION_REPLACED',
          message: '这个窗口的账号已切换，请重新进入游戏。',
        });
        return true;
      }
      const base = parseBaseRequest(body);
      const sessionTokenHash = deps.getSessionTokenHash?.(req);

      return engine.withSessionTokenHash(sessionTokenHash, () => {
      switch (pathname) {
        case '/api/actions/festival/photo':
        case '/api/actions/festival/play': {
          const current = activeUser;
          const { expectedVersion, slotIndex } = base;
          if (current.id !== user.id || req.headers['x-page-account'] !== String(current.id) ||
              expectedVersion === undefined || expectedVersion < 1) {
            throw new ActionError(400, 'INVALID_FESTIVAL', '请重新进入灯会再试一次吧。');
          }
          if (pathname === '/api/actions/festival/play') {
            if (!isFestivalPlay(body.play)) {
              throw new ActionError(400, 'INVALID_FESTIVAL', '这段灯谱没记全，重新进入灯会再试一次吧。');
            }
            sendJson(res, 200, engine.completeFestivalPlay(current.id, slotIndex, expectedVersion, body.play));
            return true;
          }
          let photo: FestivalPhoto | null = null;
          if (body.action === 'hang' && isLamp(body.street) &&
              typeof body.gameId === 'string' && body.gameId.length <= 64) {
            const pair = deps.winningPair(req, current.id, slotIndex, expectedVersion, body.gameId);
            if (!pair) {
              throw new ActionError(409, 'PHOTO_EXPIRED', '这一场已散场，可以先把合照保存到本机。');
            }
            photo = { pair, street: body.street };
          } else if (body.action !== 'remove') {
            throw new ActionError(400, 'INVALID_FESTIVAL', '请选择一张合照。');
          }
          sendJson(res, 200, engine.setFestivalPhoto(current.id, slotIndex, expectedVersion, photo));
          return true;
        }

        case '/api/actions/shop/buy-item': {
          const itemId = parseOptionalString(body.itemId, '道具编号') ?? '';
          const count = parseOptionalNumber(body.count, '购买数量');
          const out = engine.shopBuyItem(user.id, { ...base, itemId, count });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/shop/buy-costume': {
          const costumeId = parseOptionalString(body.costumeId, '服装编号') ?? '';
          const currency = parseOptionalString(body.currency, '兑换方式') as
            | 'pearls'
            | 'stamps'
            | undefined;
          const out = engine.shopBuyCostume(user.id, { ...base, costumeId, currency });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/shop/stamp-draw': {
          const action = parseOptionalString(body.action, '操作方式') as
            | 'draw'
            | 'exchange'
            | undefined;
          const mode = parseOptionalString(body.mode, '抽奖模式') as
            | 'single'
            | 'five'
            | undefined;
          const offerId = parseOptionalString(body.offerId, '兑换编号');
          const out = engine.shopStampDraw(user.id, { ...base, action, mode, offerId });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/gacha/summon-roll': {
          const tier = parseOptionalString(body.tier, '召唤方式') as
            | 'free'
            | 'pearl'
            | undefined;
          const action = parseOptionalString(body.action, '召唤操作') as
            | 'roll'
            | 'discover'
            | 'expand'
            | undefined;
          const useVoucher = parseOptionalBoolean(body.useVoucher, '重置券选项');
          const out = engine.gachaSummonRoll(user.id, { ...base, tier, action, useVoucher });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/gacha/summon-catch': {
          const ballId = parseOptionalString(body.ballId, '精灵球编号');
          const action = parseOptionalString(body.action, '契约操作') as
            | 'catch'
            | 'contract'
            | 'abandon'
            | undefined;
          const out = engine.gachaSummonCatch(user.id, { ...base, ballId, action });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/gacha/hunt-draw': {
          const kind = (parseOptionalString(body.kind, '玩法类型') ?? '') as HuntKind;
          const tier = parseOptionalNumber(body.tier, '档位') as 1 | 2 | 3 | undefined;
          const action = parseOptionalString(body.action, '操作方式') as
            | 'draw'
            | 'pickup'
            | undefined;
          const count = parseOptionalNumber(body.count, '次数');
          const depositToBox = parseOptionalBoolean(body.depositToBox, '暂存箱选项');
          const useVoucher = parseOptionalBoolean(body.useVoucher, '重置券选项');
          const out = engine.gachaHuntDraw(user.id, {
            ...base,
            kind,
            tier,
            action,
            count,
            depositToBox,
            useVoucher,
          });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/gacha/egg-shop': {
          const action = (parseOptionalString(body.action, '孵蛋操作') ?? '') as 'buy' | 'hatch';
          const tier = (parseOptionalString(body.tier, '精灵蛋种类') ?? '') as 'silver' | 'gold';
          const out = engine.gachaEggShop(user.id, { ...base, action, tier });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/gacha/dragon-orb': {
          const action = parseOptionalString(body.action, '龙珠操作') as
            | 'collect'
            | 'summon'
            | undefined;
          const out = engine.gachaDragonOrb(user.id, { ...base, action });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/gacha/constellation-draw': {
          const action = parseOptionalString(body.action, '星座操作') as
            | 'light'
            | 'advance'
            | undefined;
          const signIndex = parseOptionalNumber(body.signIndex, '星座序号');
          const starIndex = parseOptionalNumber(body.starIndex, '星辰序号');
          const usePearls = parseOptionalBoolean(body.usePearls, '珍珠点亮选项');
          const useVoucher = parseOptionalBoolean(body.useVoucher, '重置券选项');
          const out = engine.gachaConstellationDraw(user.id, {
            ...base,
            action,
            signIndex,
            starIndex,
            usePearls,
            useVoucher,
          });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/gacha/flip-card': {
          const action = parseOptionalString(body.action, '翻牌操作') as
            | 'flip'
            | 'reset'
            | undefined;
          const cardIndex = parseOptionalNumber(body.cardIndex, '星光牌编号');
          const useVoucher = parseOptionalBoolean(body.useVoucher, '重置券选项');
          const out = engine.gachaFlipCard(user.id, {
            ...base,
            action,
            cardIndex,
            useVoucher,
          });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/pet/iv-wash': {
          const spriteUid = parseOptionalString(body.spriteUid, '精灵编号') ?? '';
          const useVoucher = parseOptionalBoolean(body.useVoucher, '重置券选项');
          const out = engine.petIvWash(user.id, { ...base, spriteUid, useVoucher });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/pet/nature-roll': {
          const spriteUid = parseOptionalString(body.spriteUid, '精灵编号') ?? '';
          const useVoucher = parseOptionalBoolean(body.useVoucher, '重置券选项');
          const out = engine.petNatureRoll(user.id, { ...base, spriteUid, useVoucher });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/pet/nature-upgrade': {
          const spriteUid = parseOptionalString(body.spriteUid, '精灵编号') ?? '';
          const out = engine.petNatureUpgrade(user.id, { ...base, spriteUid });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/pet/ev-allocate': {
          const spriteUid = parseOptionalString(body.spriteUid, '精灵编号') ?? '';
          const stat = parseOptionalString(body.stat, '能力项目') as StatKey | undefined;
          const amount = parseOptionalNumber(body.amount, '分配点数');
          const reset = parseOptionalBoolean(body.reset, '重置选项');
          const out = engine.petEvAllocate(user.id, { ...base, spriteUid, stat, amount, reset });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/island': {
          const map = sanitizeMapId(body.map);
          const { expectedVersion, slotIndex } = base;
          const useVoucher = parseOptionalBoolean(body.useVoucher, '重置券选项');
          const refillDream = parseOptionalBoolean(body.refillDream, '补充次数选项');
          if (!map || !expectedVersion || typeof body.period !== 'number' || !Number.isSafeInteger(body.period) ||
              (body.uid !== undefined && (typeof body.uid !== 'string' || body.uid.length>128)) ||
              (body.sequence !== undefined && (typeof body.sequence !== 'string' || !/^[012]{4}$/.test(body.sequence)))) {
            throw new ActionError(400,'INVALID_ISLAND','请重新进入环岛巡礼。');
          }
          sendJson(res,200,engine.playIsland(user.id,slotIndex,expectedVersion,{
            map,
            period:body.period,
            uid:body.uid,
            sequence:body.sequence,
            ...(useVoucher !== undefined ? { useVoucher } : {}),
            ...(refillDream !== undefined ? { refillDream } : {}),
          }));
          return true;
        }
        case '/api/actions/pet/mega-evolve': {
          const spriteUid = parseOptionalString(body.spriteUid, '精灵编号') ?? '';
          const out = engine.petMegaEvolve(user.id, { ...base, spriteUid });
          sendJson(res, 200, out);
          return true;
        }

        case '/api/actions/event/claim-nianshou': {
          const slotHeader = req.headers['x-slot-version'];
          const selectedSlotVersion =
            slotHeader === undefined
              ? undefined
              : typeof slotHeader === 'string' && /^[1-9]\d*$/.test(slotHeader)
                ? Number(slotHeader)
                : Number.NaN;
          const out = engine.eventClaimNianshou(activeUser.id, base, selectedSlotVersion);
          sendJson(res, 200, out);
          return true;
        }

        default:
          return false;
      }
      });
    } catch (err) {
      sendActionError(sendJson, res, err);
      return true;
    }
  };
}
