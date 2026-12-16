/**
 * Compact isomorphic Epoch-1 dictionary generator (zero `node:fs` dependency).
 * Covers the full 2048-bit species bitmap domain (`1..1000` original + post-488
 * including `#522 zhugeliang` / `#523 simayi`, `1001..2000` cross-domain slots)
 * plus active skills, items, charms, costumes, natures, maps, and caughtMaps.
 */

export interface DictionaryDataJson {
  dictEpoch: number;
  dexBitmapBits: number;
  dexOriginalRange: [number, number];
  dexBrainwaveRange: [number, number];
  speciesByNum: Record<string, string>;
  skills: string[];
  items: string[];
  charms: string[];
  costumes: string[];
  natures: string[];
  maps: string[];
  huntKinds: string[];
  crops: string[];
  weathers: string[];
  gymRanks: string[];
  domains: string[];
  caughtMaps?: string[];
}

const OFFICIAL_DEX_HOLES = new Set<number>([
  73, 74, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97,
  221, 357, 358, 453, 454, 455, 469, 470, 471, 472,
]);

const NAMED_SPECIES: Record<number, string> = {
  1: 'youyalu', 2: 'nenyelu', 3: 'huaguanlu', 4: 'huoxintu', 5: 'huoweitu', 6: 'huobaotu',
  7: 'boboxiong', 8: 'bonaxiong', 9: 'liebowang', 12: 'feifeitouling', 13: 'xiaoshun',
  15: 'shunmaoquan', 16: 'zuandishu', 18: 'bobo', 22: 'juanjuanmao', 23: 'mianmianqiu',
  27: 'nuanyingwu', 30: 'shandianliequan', 32: 'cilijuxie', 36: 'haodouxiong',
  37: 'mandouxiongmao', 41: 'jianjiashou', 45: 'baoshilong', 53: 'nainaihua', 54: 'kele',
  55: 'kelebing', 56: 'xiaofatiao_alt', 67: 'dukuoyu', 68: 'duwoniu', 77: 'wushitanglang',
  79: 'xueweishi', 99: 'xiakuku', 100: 'xialulu', 142: 'feifeiwang', 183: 'liehunshou',
  195: 'huopushou', 218: 'shuiyuehu', 223: 'akuyao', 224: 'dukuyao', 231: 'dianmiemie',
  232: 'jingdianlingyang', 244: 'haidanwan', 245: 'cihaidan', 247: 'kawadi',
  249: 'xiongmaodaxia', 250: 'xiaoduxie', 251: 'jixiewuduxie', 252: 'kongka', 253: 'fukongyi',
  254: 'cuisite', 255: 'xiannvlong', 256: 'caihongma', 257: 'xiaobaijiao', 258: 'jiaojiaobai',
  259: 'youmolong', 260: 'moyanlong', 261: 'ciligange', 262: 'heizichong', 263: 'caiqichong',
  264: 'tingjianjing', 265: 'kuangyaoyu', 266: 'gangchilongyu', 267: 'baibaicao',
  268: 'momohua', 269: 'qijiaochong', 270: 'numuxie', 271: 'caojingshou', 272: 'yanjingtu',
  273: 'shuijingxiong', 274: 'dianlili', 275: 'leiyunao', 276: 'xiaoyanzhu2', 277: 'direzhu2',
  278: 'xiaoguaichong', 279: 'guailangzhu', 280: 'xixi', 281: 'duzhuzhu', 282: 'dusuhaibao',
  283: 'wasiqiu', 284: 'huoguanma', 285: 'lianpaoyu', 286: 'xiaolingtong', 287: 'tonglingxiao',
  288: 'jiedi', 289: 'jienuosi', 290: 'jiediwusi', 291: 'lingling', 292: 'xiaojiejie',
  293: 'jiejieta', 294: 'nanguawawa', 295: 'nanguafeijiang', 296: 'cuidada', 297: 'cuiyida',
  298: 'chenchen', 299: 'chenjinghu', 300: 'boli', 301: 'woli', 302: 'ailuosi', 303: 'tianer',
  304: 'haizeer', 305: 'mogudashi', 306: 'linglingmie', 307: 'linglingyang', 308: 'haqicao',
  309: 'liuliuhua', 310: 'liyangui', 311: 'kaiyangui', 312: 'yadi', 313: 'yaqi', 314: 'yagusi',
  315: 'zhenyadi', 316: 'zhenyaqi', 317: 'zhenyagusi', 318: 'huanxiongbaobao2',
  319: 'lihuanxiong2', 320: 'huanxiongxiaozi', 321: 'huanxiongjieke', 322: 'jiqiaodouxiong',
  324: 'jiqiaomoling', 325: 'yanyan', 326: 'yanxiaohu', 327: 'yitenuosi', 328: 'duonuo',
  329: 'yanjiagui', 330: 'rubi', 331: 'qiakesi', 332: 'tifeng', 333: 'tisitan', 334: 'duxiaoyu',
  335: 'duyuer', 336: 'lima', 337: 'huofuxiong', 338: 'xiaoxiaoya', 339: 'meicaolu',
  342: 'diaodenggui', 343: 'lulu', 344: 'gangtiejialulu', 345: 'xiaobingxiang',
  346: 'bingzhumaoxiang', 347: 'gangdanlulu', 348: 'timo', 349: 'bingka', 350: 'keruika',
  351: 'youshuiyi', 352: 'jushuiyi', 353: 'lingke', 354: 'zhake', 355: 'luni',
  356: 'wapianlong', 359: 'lvyanjuxi', 360: 'baersa', 361: 'feiyinu', 362: 'feiyibao',
  363: 'xiaocaoshou', 364: 'caolongshou', 365: 'qiaobaka', 366: 'qiaoba', 367: 'guowangqiaoba',
  368: 'dumate', 369: 'xiaofenghuo', 370: 'huotouniu', 371: 'yifulin', 372: 'pipinuo',
  373: 'pengkesanbao',
  521: 'zhouyu', 522: 'zhugeliang', 523: 'simayi', 524: 'guanyu', 525: 'mosangke',
  526: 'sheng_yitenuosi', 527: 'miaomiao', 528: 'gulu', 529: 'weikenila', 530: 'jiama',
  531: 'yuyuehu', 532: 'yishenfeng', 533: 'salatuo', 534: 'asidunyaola', 535: 'lanbo',
  536: 'bafei', 537: 'bingxiaojie', 538: 'nenyuhu', 539: 'yuntenghu', 540: 'bangjialadi',
  541: 'businiao', 542: 'shangguyanmo',
};

export function buildEpoch1DictionaryData(): DictionaryDataJson {
  const speciesByNum: Record<string, string> = {};
  for (let i = 1; i <= 488; i++) {
    if (OFFICIAL_DEX_HOLES.has(i)) continue;
    speciesByNum[String(i)] = NAMED_SPECIES[i] ?? `orig_${String(i).padStart(3, '0')}`;
  }
  for (let i = 521; i <= 542; i++) {
    const slug = NAMED_SPECIES[i];
    if (slug) speciesByNum[String(i)] = slug;
  }
  for (let i = 1001; i <= 2000; i++) {
    speciesByNum[String(i)] = `x${i}`;
  }

  return {
    dictEpoch: 1,
    dexBitmapBits: 2048,
    dexOriginalRange: [1, 1000],
    dexBrainwaveRange: [1001, 2048],
    speciesByNum,
    skills: [
      'anying_qiu', 'anying_zhouyin', 'baolie_nuyan', 'bingshuang_zhili', 'bingshuang_zhiwu',
      'bingzhui', 'chaoneng_bingfeng', 'chelun_zhua', 'chenshui_zhige', 'chonghuang_wange',
      'chongyao', 'cong_wanli_chuqu', 'cuimian_fen', 'da_wuxianggong', 'dadi_xuanwo',
      'dandan_youshang', 'daoren', 'dianci_pao', 'dianguang_shihuo', 'dianji', 'diyu_zhanche',
      'dizhen', 'dizhibo', 'donggan_guangbo', 'douzhi_angyang', 'du_shang_jiadu',
      'duanzui_zhiren', 'duqi', 'duren_zhan', 'emo_diyu', 'ezai', 'fangqi_zhiliao',
      'fatiao_memeda', 'feiye_kuaidao', 'fengbao_qinxi', 'fengji', 'fentian_judu',
      'fentian_lieyan', 'fuchou_yizhi', 'fuchou_zhiyi', 'gaoya_shuipao', 'geshan_daniu',
      'guanghe_zuoyong', 'guisi', 'haixiao', 'haiyang_botao', 'hanmolabi', 'hudun', 'huohua',
      'huomiao', 'huoyan_youhuo', 'jiaoji', 'jidong_hanliu', 'jiguang', 'jiguang_jianong',
      'jingshen_qiangnian', 'jisheng_zhongzi', 'jisu_shexian', 'jiuyou_wushuang', 'judu',
      'judu_zhiyi', 'julong_haojiao', 'julong_jianong', 'kongqi_zhan', 'kuangfeng',
      'lieri_yanyang', 'lieyan_chongfeng', 'lingbing_huan', 'linghun_ganshe',
      'linghun_zhaohuan', 'liushui_zhili', 'lizi_chongji', 'longxi', 'longzhi_bihu', 'longzhua',
      'longzun', 'mabi_dianzhan', 'mantian_piaoxue', 'molong_jupao', 'moti', 'nani', 'ningshen',
      'picao_rouhou', 'qiankun_po', 'qingwu_feiyang', 'qiyushu', 'sadan_qiyue', 'shachen_bao',
      'shami_quan', 'shandian_hudun', 'shanggou_quan', 'shanggu_xuemai', 'shenglong_aoxiang',
      'shengyu_zhicai', 'shexian', 'shiguang_tuoyan', 'shiwan_fute', 'shizi_jian',
      'shufu_zhiyan', 'shuiqiang', 'shuizhi_nuzhua', 'shuzui_zhijing', 'siling_qiu',
      'siwang_tuoyan', 'suolun_shexian', 'tengman_shufu', 'tiewei', 'tisitan_zhinu',
      'tongsheng_gongsi', 'tounao_qianghua', 'wanshi_leijie', 'wuying_xiangzhu', 'xiadaole',
      'xiaobobo', 'xiaodiji', 'xiaoye_xiqu', 'xiee_longyan', 'xiewu', 'xieyao',
      'xinghong_baofu', 'xuanbing_jinghua', 'xuanbing_sanjie', 'xuanfeng_zhuan', 'xunxin',
      'xuqi', 'xuruo_shexian', 'xuyuan_zhijiang', 'yanbeng', 'yeyu_mengxi', 'yinfeng',
      'yishen_futi', 'yizhibaoyuan', 'yueye_jianglin', 'zhen_weiba_wushuang',
      'zhendang_zhongji', 'zhenqi_dan', 'zhicai', 'zhongquan_yushang', 'zhoulang_zhihun',
      'zhuanao', 'zhuangji', 'ziran_laolong', 'ziwo_fuyuan', 'zouni',
    ],
    items: [
      'ball_great', 'ball_master', 'ball_normal', 'ball_ultra', 'dish_levelup', 'donut_large',
      'donut_mid', 'donut_small', 'dragon_orb', 'egg_gold', 'egg_silver', 'ev_fruit',
      'ev_reset_tonic', 'hotspring_egg_red', 'hotspring_egg_white', 'iv_stone', 'mega_core',
      'nature_tonic', 'potion_high', 'potion_mid', 'potion_small', 'pp_elixir',
      'quality_capsule', 'restore_card', 'status_cure',
    ],
    charms: [
      'charm_hp_1', 'charm_atk_1', 'charm_def_1', 'charm_spatk_1', 'charm_spdef_2',
      'charm_spd_2', 'charm_hp_3', 'charm_atk_3', 'charm_spatk_3', 'charm_spd_3',
    ],
    costumes: [
      'starter_cap', 'cute_duck', 'cool_guy', 'sprite_knight', 'ice_penguin', 'king_crown',
    ],
    natures: [
      '保守Ⅲ', '勇敢Ⅲ', '固执', '固执Ⅱ', '固执Ⅲ', '大胆', '大胆Ⅱ', '大胆Ⅲ',
      '安静', '安静Ⅱ', '安静Ⅲ', '寂寞', '寂寞Ⅱ', '寂寞Ⅲ', '平常', '开朗Ⅲ',
      '慎重', '慎重Ⅱ', '慎重Ⅲ', '无虑', '无虑Ⅱ', '无虑Ⅲ', '淘气', '淘气Ⅱ',
      '淘气Ⅲ', '温和', '温和Ⅱ', '温和Ⅲ', '胆小Ⅲ', '谨慎', '谨慎Ⅱ', '谨慎Ⅲ',
      '顽皮', '顽皮Ⅱ', '顽皮Ⅲ', '马虎', '马虎Ⅱ', '马虎Ⅲ',
    ],
    maps: [
      'home', 'manor', 'route11', 'shanbei', 'gym_victory', 'lanxing', 'qijie', 'chunlei',
      'gym_forest', 'route15', 'eco_bamboo', 'eco_ice', 'battle_center', 'gym_steel', 'shenshou',
    ],
    huntKinds: ['charm', 'pick', 'train', 'feast'],
    crops: ['berry_exp', 'pearl_melon', 'iv_peach', 'shiny_herb'],
    weathers: ['sunny', 'clear', 'rain', 'snow', 'moon', 'sand'],
    gymRanks: ['3A', '2A', 'A'],
    domains: ['d01', 'd02', 'd03', 'd04', 'd05', 'd06', 'd07', 'd08', 'd09', 'd10'],
    caughtMaps: [
      '源深镇', '源深镇 · 孵蛋室', '源深镇 · 精灵庄园', '11号公路', '扇贝镇', '胜利道馆',
      '蓝星镇', '蓝星镇 · 幻梦空间', '七节镇', '春雷市', '春雷市 · 幻梦空间', '森林道馆',
      '15号公路', '生态区一 · 绿竹林', '生态区二 · 冰雪洞穴', '对战中心', '钢铁道馆',
      '神兽山顶', '赛番市', '万象炼妖炉', '无尽高塔', '世界裂隙',
    ],
  };
}
