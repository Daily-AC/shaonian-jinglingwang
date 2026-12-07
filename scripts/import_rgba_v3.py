#!/usr/bin/env python3
"""
《少年精灵王》V3 原版透明 RGBA 精灵批量导入脚本（严格幂等 / 零覆盖 V2 资产）

数据源（只读）：
  - research/spec/pokedex_462_status.json
  - research/archive/rgba_manifest.json
  - research/archive/7k7k_dex_articles_full.json
  - research/archive/rgba_sprites/*.png
  - research/archive/ego/images/tb_3273132253_2.jpg (诸葛亮 & 司马懿白底立绘，带外发光去底)
  - src/data/sprites.ts (读取现有 71 只 V2 物种，防止任何 slug / dexId / 文件冲突)
  - src/data/skills.ts (校验 100% 技能 ID 合法)
  - src/data/fullDexArchive.ts (提取 V2 漏链的 14 只图鉴映射)

输出（仅写入本模块拥有文件）：
  - public/assets/sprites/<new_slug>.png (+ <new_slug>_shiny.png)
  - public/assets/sprites/yadi_shiny.png, yaqi_shiny.png (仅新增缺失异色，绝不覆盖 yadi.png/yaqi.png)
  - src/data/spritesV3Imported.ts
  - research/sheet_v3_imported_rgba.jpg (6x5 棋盘格 QA 验收图，前 3 格固定为 #338 小小芽 / #339 美草鹿 / #339 美草鹿异色)
"""

from __future__ import annotations

import json
import os
import re
import sys
from collections import deque
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
RGBA_SRC_DIR = ROOT / 'research/archive/rgba_sprites'
SPRITE_OUT_DIR = ROOT / 'public/assets/sprites'
EGO_RIVAL_IMG = ROOT / 'research/archive/ego/images/tb_3273132253_2.jpg'
TS_OUT_PATH = ROOT / 'src/data/spritesV3Imported.ts'
SHEET_OUT_PATH = ROOT / 'research/sheet_v3_imported_rgba.jpg'

CANVAS_SIZE = 440
PAD_RATIO = 0.06  # 6% padding -> 26px border, 388x388 usable box, bottom-anchored
RADAR_SCALE = 145.0

# 严格禁词检查（与 scripts/test-engine.ts 保持完全一致）
FORBIDDEN_META_RE = re.compile(
    r'重逢版|重逢号|重逢之约|回忆直通车|时光博物馆|7k7k|4399|停服|关服|老玩家|'
    r'原版实证|原版铁律|原版特色|狂按 F5|Web Audio|snjlw_save_v1|青木镇|内容农场|营销号|2013|2014'
)

# 精确拼音 slug 映射（全部 93 只原生透明 RGBA 新物种；跳过 #323 小发条因与 V2 xiaofatiao_alt 像素完全一致）
DEX_TO_SLUG: dict[int, str] = {
    67: 'dukuoyu',
    68: 'duwoniu',
    99: 'xiakuku',
    223: 'akuyao',
    224: 'dukuyao',
    231: 'dianmiemie',
    232: 'jingdianlingyang',
    244: 'haidanwan',
    245: 'cihaidan',
    247: 'kawadi',
    249: 'xiongmaodaxia',
    250: 'xiaoduxie',        # 从 #251 allOriginalRgbaNormal 拆出的初阶原版透明图 p1
    251: 'jixiewuduxie',     # #251 二阶原版透明图 thumb (279x306)
    252: 'kongka',
    253: 'fukongyi',
    256: 'caihongma',
    257: 'xiaobaijiao',
    258: 'jiaojiaobai',
    259: 'youmolong',
    260: 'moyanlong',
    261: 'ciligange',
    262: 'heizichong',
    263: 'caiqichong',
    264: 'tingjianjing',
    265: 'kuangyaoyu',
    266: 'gangchilongyu',
    267: 'baibaicao',
    268: 'momohua',
    269: 'qijiaochong',
    270: 'numuxie',
    274: 'dianlili',
    276: 'xiaoyanzhu2',
    277: 'direzhu2',
    278: 'xiaoguaichong',
    279: 'guailangzhu',
    280: 'xixi',
    281: 'duzhuzhu',
    282: 'dusuhaibao',
    283: 'wasiqiu',
    284: 'huoguanma',
    285: 'lianpaoyu',
    286: 'xiaolingtong',
    287: 'tonglingxiao',
    288: 'jiedi',
    289: 'jienuosi',
    291: 'lingling',
    292: 'xiaojiejie',
    293: 'jiejieta',
    296: 'cuidada',
    297: 'cuiyida',
    298: 'chenchen',
    303: 'tianer',
    304: 'haizeer',
    305: 'mogudashi',
    306: 'linglingmie',
    307: 'linglingyang',
    308: 'haqicao',
    309: 'liuliuhua',
    315: 'zhenyadi',
    316: 'zhenyaqi',
    318: 'huanxiongbaobao2',
    319: 'lihuanxiong2',
    320: 'huanxiongxiaozi',
    321: 'huanxiongjieke',
    322: 'jiqiaodouxiong',
    # 323 小发条 -> 跳过：与 V2 xiaofatiao_alt (+ _shiny) 像素均值差仅 2.47/255，且已在 fullDexArchive 关联
    325: 'yanyan',
    328: 'duonuo',
    330: 'rubi',
    334: 'duxiaoyu',
    335: 'duyuer',
    336: 'lima',
    337: 'huofuxiong',
    338: 'xiaoxiaoya',
    339: 'meicaolu',
    343: 'lulu',
    347: 'gangdanlulu',
    348: 'timo',
    349: 'bingka',
    350: 'keruika',
    351: 'youshuiyi',
    352: 'jushuiyi',
    355: 'luni',
    356: 'wapianlong',
    359: 'lvyanjuxi',
    361: 'feiyinu',
    362: 'feiyibao',
    363: 'xiaocaoshou',
    364: 'caolongshou',
    365: 'qiaobaka',
    367: 'guowangqiaoba',
    368: 'dumate',
    369: 'xiaofenghuo',
    370: 'huotouniu',
}

# 显示名称覆写（用于区分重名纪念形态）
DISPLAY_NAME_OVERRIDES: dict[int, str] = {
    251: '机械五毒蝎',
}

# 明确进化链映射：slug -> (evolvesTo_slug, evolveLevel)
EVO_LINKS: dict[str, tuple[str, int]] = {
    'dukuoyu': ('duwoniu', 24),
    'akuyao': ('dukuyao', 26),
    'dianmiemie': ('jingdianlingyang', 26),
    'haidanwan': ('cihaidan', 25),
    'xiaoduxie': ('jixiewuduxie', 32),
    'kongka': ('fukongyi', 34),
    'xiaobaijiao': ('jiaojiaobai', 36),
    'youmolong': ('moyanlong', 38),
    'heizichong': ('caiqichong', 22),
    'kuangyaoyu': ('gangchilongyu', 36),
    'baibaicao': ('momohua', 24),
    'qijiaochong': ('numuxie', 25),
    'dianlili': ('leiyunao', 34),            # 接入 V2 #275 雷云獒
    'xiaoyanzhu2': ('direzhu2', 28),
    'xiaoguaichong': ('guailangzhu', 34),
    'duzhuzhu': ('dusuhaibao', 36),
    'wasiqiu': ('huoguanma', 24),
    'xiaolingtong': ('tonglingxiao', 25),
    'jiedi': ('jienuosi', 22),
    'jienuosi': ('jiediwusi', 38),           # 接入 V2 #290 杰迪乌斯
    'xiaojiejie': ('jiejieta', 25),
    'cuidada': ('cuiyida', 36),
    'chenchen': ('chenjinghu', 36),          # 接入 V2 #299 晨晶虎
    'tianer': ('haizeer', 24),
    'linglingmie': ('linglingyang', 24),
    'haqicao': ('liuliuhua', 24),
    'zhenyadi': ('zhenyaqi', 24),
    'zhenyaqi': ('zhenyagusi', 40),          # 接入 V2 #317 真·亚古斯
    'huanxiongbaobao2': ('lihuanxiong2', 18),
    'lihuanxiong2': ('huanxiongxiaozi', 30),
    'huanxiongxiaozi': ('huanxiongjieke', 42),
    'yanyan': ('yanxiaohu', 36),             # 接入 V2 #326 焰霄虎
    'duonuo': ('yanjiagui', 34),             # 接入 V2 #329 岩甲龟
    'rubi': ('qiakesi', 36),                 # 接入 V2 #331 恰克斯
    'duxiaoyu': ('duyuer', 34),
    'xiaoxiaoya': ('meicaolu', 36),          # 重点：#338 小小芽 -> #339 美草鹿 (Lv.36)
    'lulu': ('gangtiejialulu', 36),          # 接入 V2 #344 钢铁加鲁鲁
    'bingka': ('keruika', 36),
    'youshuiyi': ('jushuiyi', 25),
    'luni': ('wapianlong', 26),
    'feiyinu': ('feiyibao', 25),
    'xiaocaoshou': ('caolongshou', 34),
    'xiaofenghuo': ('huotouniu', 34),
}

# 超进化关联到已有 V2 基础形态的 baseStageId
BASE_STAGE_OVERRIDES: dict[str, str] = {
    'ciligange': 'cilijuxie',  # #261 磁力钢颚 <- V2 #032 磁力巨蟹
}

# 已有 V2 物种缺失的独立异色原版 RGBA 补丁（绝不覆盖普通版 PNG）
BONUS_V2_SHINY: list[dict[str, Any]] = [
    {
        'speciesId': 'yadi',
        'dexId': 312,
        'name': '亚迪',
        'normalSource': '7k_637217_p1_亚迪_3dfbd2.png',
        'shinySource': '7k_637217_p2_亚迪_0e926f.png',
        'outFile': 'yadi_shiny.png',
    },
    {
        'speciesId': 'yaqi',
        'dexId': 313,
        'name': '亚奇',
        'normalSource': '7k_637219_p1_亚奇_4c8b4f.png',
        'shinySource': '7k_637219_p2_亚奇_1a9404.png',
        'outFile': 'yaqi_shiny.png',
    },
]

# 角色数值原型（hp, atk, def, spatk, spdef, spd 权重）
ARCHETYPES: dict[str, tuple[float, float, float, float, float, float]] = {
    'phys_fast': (0.155, 0.210, 0.145, 0.130, 0.145, 0.215),
    'phys_bruiser': (0.180, 0.215, 0.185, 0.125, 0.150, 0.145),
    'phys_tank': (0.195, 0.175, 0.220, 0.120, 0.175, 0.115),
    'sp_fast': (0.155, 0.125, 0.140, 0.215, 0.155, 0.210),
    'sp_caster': (0.165, 0.125, 0.150, 0.220, 0.190, 0.150),
    'sp_tank': (0.195, 0.125, 0.170, 0.180, 0.210, 0.120),
    'balanced': (0.172, 0.172, 0.162, 0.168, 0.162, 0.164),
    'mixed_ace': (0.162, 0.185, 0.152, 0.188, 0.153, 0.160),
    'deer_grace': (0.168, 0.130, 0.148, 0.202, 0.176, 0.176),
}

# 指定个别物种的数值原型
SLUG_ARCHETYPE: dict[str, str] = {
    'xiaoxiaoya': 'deer_grace',
    'meicaolu': 'deer_grace',
    'dukuoyu': 'sp_tank',
    'duwoniu': 'sp_tank',
    'akuyao': 'phys_fast',
    'dukuyao': 'phys_fast',
    'dianmiemie': 'sp_fast',
    'jingdianlingyang': 'sp_fast',
    'haidanwan': 'phys_tank',
    'cihaidan': 'phys_tank',
    'kawadi': 'mixed_ace',
    'xiongmaodaxia': 'phys_fast',
    'xiaoduxie': 'phys_bruiser',
    'jixiewuduxie': 'phys_bruiser',
    'kongka': 'sp_fast',
    'fukongyi': 'sp_fast',
    'caihongma': 'sp_fast',
    'xiaobaijiao': 'sp_fast',
    'jiaojiaobai': 'sp_fast',
    'youmolong': 'mixed_ace',
    'moyanlong': 'mixed_ace',
    'ciligange': 'phys_tank',
    'heizichong': 'phys_fast',
    'caiqichong': 'phys_fast',
    'tingjianjing': 'phys_tank',
    'kuangyaoyu': 'phys_bruiser',
    'gangchilongyu': 'phys_bruiser',
    'baibaicao': 'sp_caster',
    'momohua': 'sp_caster',
    'qijiaochong': 'phys_bruiser',
    'numuxie': 'phys_bruiser',
    'xiaoyanzhu2': 'phys_fast',
    'direzhu2': 'phys_fast',
    'xiaoguaichong': 'phys_fast',
    'guailangzhu': 'phys_fast',
    'xixi': 'sp_caster',
    'duzhuzhu': 'sp_tank',
    'dusuhaibao': 'sp_tank',
    'wasiqiu': 'sp_caster',
    'huoguanma': 'sp_caster',
    'lianpaoyu': 'sp_caster',
    'xiaolingtong': 'sp_caster',
    'tonglingxiao': 'sp_caster',
    'lingling': 'sp_fast',
    'xiaojiejie': 'phys_bruiser',
    'jiejieta': 'phys_bruiser',
    'cuidada': 'sp_fast',
    'cuiyida': 'sp_fast',
    'tianer': 'balanced',
    'haizeer': 'sp_caster',
    'mogudashi': 'sp_tank',
    'linglingmie': 'balanced',
    'linglingyang': 'sp_tank',
    'haqicao': 'sp_caster',
    'liuliuhua': 'sp_caster',
    'huanxiongbaobao2': 'phys_fast',
    'lihuanxiong2': 'phys_fast',
    'huanxiongxiaozi': 'phys_fast',
    'huanxiongjieke': 'phys_fast',
    'jiqiaodouxiong': 'phys_bruiser',
    'duxiaoyu': 'sp_fast',
    'duyuer': 'sp_fast',
    'lima': 'phys_fast',
    'huofuxiong': 'phys_bruiser',
    'gangdanlulu': 'sp_tank',
    'timo': 'sp_fast',
    'bingka': 'sp_fast',
    'keruika': 'sp_fast',
    'youshuiyi': 'balanced',
    'jushuiyi': 'phys_bruiser',
    'luni': 'phys_tank',
    'wapianlong': 'phys_tank',
    'lvyanjuxi': 'phys_bruiser',
    'feiyinu': 'phys_fast',
    'feiyibao': 'sp_fast',
    'xiaocaoshou': 'phys_bruiser',
    'caolongshou': 'phys_bruiser',
    'qiaobaka': 'sp_fast',
    'dumate': 'sp_caster',
    'xiaofenghuo': 'phys_bruiser',
    'huotouniu': 'phys_bruiser',
    'zhugeliang': 'sp_caster',
    'simayi': 'sp_fast',
}

# 各属性可选技能分级池（全部严格来自 src/data/skills.ts，脚本运行时 100% 校验）
TYPE_SKILL_POOLS: dict[str, dict[str, list[str]]] = {
    '草': {
        'early': ['xiaoye_xiqu', 'tengman_shufu', 'feiye_kuaidao'],
        'util': ['jisheng_zhongzi', 'guanghe_zuoyong', 'ziran_laolong'],
        'mid': ['daoren', 'feiye_kuaidao', 'zhicai'],
        'high': ['qingwu_feiyang', 'daoren', 'zhicai'],
    },
    '火': {
        'early': ['huomiao', 'huohua'],
        'util': ['huoyan_youhuo', 'lieri_yanyang'],
        'mid': ['lieyan_chongfeng', 'huohua'],
        'high': ['fentian_lieyan', 'diyu_zhanche', 'baolie_nuyan'],
    },
    '水': {
        'early': ['shuiqiang', 'shuizhi_nuzhua'],
        'util': ['liushui_zhili', 'qiyushu', 'fuchou_yizhi'],
        'mid': ['shuizhi_nuzhua', 'gaoya_shuipao'],
        'high': ['haixiao', 'haiyang_botao', 'gaoya_shuipao'],
    },
    '电': {
        'early': ['dianji', 'dianguang_shihuo'],
        'util': ['shandian_hudun', 'ezai'],
        'mid': ['mabi_dianzhan', 'shiwan_fute'],
        'high': ['dianci_pao', 'wanshi_leijie', 'shiwan_fute'],
    },
    '飞': {
        'early': ['fengji', 'wuying_xiangzhu', 'kuangfeng'],
        'util': ['yishen_futi'],
        'mid': ['kongqi_zhan', 'kuangfeng'],
        'high': ['fengbao_qinxi', 'lizi_chongji', 'kongqi_zhan'],
    },
    '毒': {
        'early': ['duqi'],
        'util': ['judu', 'sadan_qiyue'],
        'mid': ['du_shang_jiadu', 'duren_zhan', 'judu_zhiyi'],
        'high': ['fentian_judu', 'judu_zhiyi', 'duren_zhan'],
    },
    '虫': {
        'early': ['chongyao'],
        'util': ['shufu_zhiyan'],
        'mid': ['fuchou_zhiyi', 'shizi_jian'],
        'high': ['chonghuang_wange', 'shizi_jian', 'fuchou_zhiyi'],
    },
    '地': {
        'early': ['xiaodiji', 'dizhibo'],
        'util': ['shachen_bao'],
        'mid': ['yanbeng', 'dadi_xuanwo', 'dizhen'],
        'high': ['dizhen', 'tisitan_zhinu', 'dadi_xuanwo'],
    },
    '钢': {
        'early': ['shexian', 'xuanfeng_zhuan'],
        'util': ['xuruo_shexian', 'tongsheng_gongsi'],
        'mid': ['suolun_shexian', 'tiewei'],
        'high': ['duanzui_zhiren', 'tiewei', 'suolun_shexian'],
    },
    '斗': {
        'early': ['shami_quan', 'shanggou_quan'],
        'util': ['douzhi_angyang', 'da_wuxianggong'],
        'mid': ['zhongquan_yushang', 'xinghong_baofu', 'geshan_daniu'],
        'high': ['zhenqi_dan', 'qiankun_po', 'geshan_daniu'],
    },
    '超': {
        'early': ['xiaobobo', 'donggan_guangbo'],
        'util': ['tounao_qianghua', 'xiadaole', 'shiguang_tuoyan'],
        'mid': ['zouni', 'jingshen_qiangnian'],
        'high': ['xuyuan_zhijiang', 'jingshen_qiangnian', 'cong_wanli_chuqu'],
    },
    '冰': {
        'early': ['bingzhui'],
        'util': ['bingshuang_zhili', 'mantian_piaoxue', 'xuanbing_jinghua'],
        'mid': ['bingshuang_zhiwu', 'lingbing_huan'],
        'high': ['chaoneng_bingfeng', 'jidong_hanliu', 'xuanbing_sanjie'],
    },
    '龙': {
        'early': ['jiaoji', 'jiguang_jianong', 'longxi'],
        'util': ['julong_haojiao', 'longzhi_bihu'],
        'mid': ['longzhua', 'longxi'],
        'high': ['julong_jianong', 'molong_jupao', 'longzhua'],
    },
    '恶': {
        'early': ['xiewu', 'xieyao'],
        'util': ['moti', 'xunxin', 'emo_diyu', 'yueye_jianglin'],
        'mid': ['yeyu_mengxi', 'xieyao'],
        'high': ['anying_zhouyin', 'xiee_longyan', 'yeyu_mengxi'],
    },
    '鬼': {
        'early': ['guisi', 'siling_qiu'],
        'util': ['yinfeng', 'siwang_tuoyan'],
        'mid': ['anying_qiu', 'linghun_zhaohuan'],
        'high': ['jiuyou_wushuang', 'dandan_youshang', 'anying_qiu'],
    },
    '普': {
        'early': ['zhuangji', 'zhuanao', 'jisu_shexian'],
        'util': ['hudun', 'xuqi', 'ningshen', 'picao_rouhou', 'ziwo_fuyuan', 'nani', 'shanggu_xuemai'],
        'mid': ['chelun_zhua', 'hanmolabi'],
        'high': ['zhen_weiba_wushuang', 'fangqi_zhiliao', 'chelun_zhua'],
    },
    '圣': {
        'early': ['jiguang'],
        'util': ['shenglong_aoxiang'],
        'mid': ['shengyu_zhicai', 'linghun_ganshe'],
        'high': ['longzun', 'shengyu_zhicai'],
    },
}

# 重点明星物种专属技能表（全为 src/data/skills.ts 实有技能 ID）
CUSTOM_LEARNSETS: dict[str, list[tuple[int, str]]] = {
    'xiaoxiaoya': [
        (1, 'zhuangji'),
        (1, 'xiaoye_xiqu'),
        (5, 'feiye_kuaidao'),
        (9, 'jisheng_zhongzi'),
        (14, 'tengman_shufu'),
        (20, 'guanghe_zuoyong'),
        (26, 'daoren'),
        (32, 'ziran_laolong'),
    ],
    'meicaolu': [
        (1, 'xiaoye_xiqu'),
        (1, 'feiye_kuaidao'),
        (5, 'jisheng_zhongzi'),
        (10, 'tengman_shufu'),
        (18, 'guanghe_zuoyong'),
        (26, 'daoren'),
        (34, 'ziran_laolong'),
        (40, 'zhicai'),
        (48, 'qingwu_feiyang'),
    ],
    'guowangqiaoba': [
        (1, 'xiaobobo'),
        (1, 'bingzhui'),
        (5, 'tounao_qianghua'),
        (11, 'bingshuang_zhiwu'),
        (19, 'shiguang_tuoyan'),
        (27, 'jingshen_qiangnian'),
        (35, 'chaoneng_bingfeng'),
        (44, 'xuyuan_zhijiang'),
        (52, 'xuanbing_sanjie'),
    ],
    'qiaobaka': [
        (1, 'bingzhui'),
        (1, 'xiaobobo'),
        (5, 'bingshuang_zhili'),
        (11, 'lingbing_huan'),
        (20, 'tounao_qianghua'),
        (28, 'jingshen_qiangnian'),
        (36, 'chaoneng_bingfeng'),
        (46, 'jidong_hanliu'),
        (54, 'xuanbing_sanjie'),
    ],
    'xiakuku': [
        (1, 'fengji'),
        (1, 'wuying_xiangzhu'),
        (5, 'kuangfeng'),
        (12, 'yishen_futi'),
        (22, 'kongqi_zhan'),
        (32, 'ziwo_fuyuan'),
        (40, 'fengbao_qinxi'),
        (48, 'lizi_chongji'),
    ],
    'ciligange': [
        (1, 'shexian'),
        (1, 'xuanfeng_zhuan'),
        (5, 'hudun'),
        (12, 'xuruo_shexian'),
        (22, 'suolun_shexian'),
        (30, 'tiewei'),
        (40, 'tongsheng_gongsi'),
        (48, 'duanzui_zhiren'),
    ],
    'timo': [
        (1, 'xiaoye_xiqu'),
        (1, 'xiaobobo'),
        (5, 'feiye_kuaidao'),
        (10, 'jisheng_zhongzi'),
        (18, 'xiadaole'),
        (26, 'daoren'),
        (34, 'jingshen_qiangnian'),
        (42, 'ziran_laolong'),
        (50, 'qingwu_feiyang'),
    ],
    'xiongmaodaxia': [
        (1, 'zhuanao'),
        (1, 'shami_quan'),
        (5, 'shanggou_quan'),
        (11, 'douzhi_angyang'),
        (19, 'zhongquan_yushang'),
        (27, 'geshan_daniu'),
        (36, 'da_wuxianggong'),
        (44, 'xinghong_baofu'),
        (52, 'qiankun_po'),
    ],
    'zhugeliang': [
        (1, 'huomiao'),
        (1, 'jisu_shexian'),
        (5, 'huohua'),
        (12, 'lieri_yanyang'),
        (20, 'tounao_qianghua'),
        (28, 'lieyan_chongfeng'),
        (36, 'huoyan_youhuo'),
        (44, 'fentian_lieyan'),
        (52, 'baolie_nuyan'),
    ],
    'simayi': [
        (1, 'xiewu'),
        (1, 'xiaobobo'),
        (5, 'xieyao'),
        (12, 'emo_diyu'),
        (20, 'shiguang_tuoyan'),
        (28, 'jingshen_qiangnian'),
        (36, 'yeyu_mengxi'),
        (44, 'anying_zhouyin'),
        (52, 'xuyuan_zhijiang'),
    ],
}

# 重点物种手工润色图鉴简介（纯沉浸、零元叙事、零 Markdown）
CUSTOM_BIOS: dict[str, str] = {
    'xiaoxiaoya': '栖息在翠林深处的灵秀幼鹿，额顶摇曳着嫩绿流光叶角，性格乖巧却蕴藏着充沛的生命草能。',
    'meicaolu': '传说级草系名宠！修长身姿披覆翡翠叶甲与金色流光鬃毛，擅长以光合与自然之力化险为夷、克敌制胜。',
    'xiakuku': '夏努努觉醒的超进化飞翼神兽，双翅划过云端时能卷起炽烈气流与星辰羽芒，守护着神兽山高空。',
    'kawadi': '气息沉稳的传说级普通系强者，浑身凝聚着上古战意，攻守兼备且能在逆境中爆发出惊人潜能。',
    'xiongmaodaxia': '身法如电的功夫熊猫武者，招招刚猛利落、擅长连环快拳与凌空飞踢，是无数少年向往的格斗偶像。',
    'xiaoduxie': '身披紫金机械甲壳的纪念版幼蝎，钳臂装有精密能量环，虽体型小巧却已能释放精准毒雾。',
    'jixiewuduxie': '小毒蝎进化而成的重装机械毒蝎，六足如钢刃般牢牢抓地，尾针蓄满高浓度剧毒能量。',
    'fukongyi': '乘风翱翔的传说级翼系精灵，羽翼折射着晴空光晕，能以超高机动压制对手的每一回合。',
    'caihongma': '新春踏霞而来的喜庆火系骏马，奔跑时蹄下绽放绚丽虹彩火星，据说遇见它便能带来一整年好运。',
    'jiaojiaobai': '融合翠叶生机与苍穹疾风的双系灵兽，雪白尖角能召唤清风与飞叶风暴。',
    'moyanlong': '由幼魔龙浴火蜕变而成的黄金巨龙，龙翼鼓荡间吐出炽热龙息，威压震慑四方。',
    'ciligange': '磁力巨蟹超进化后的钢铁重装霸主！巨型磁能钳颚无坚不摧，双防厚实宛如移动堡垒。',
    'tingjianjing': '大岩鲸超进化而成的深海巨舰鲸，背甲宛如乘风破浪的铁甲艇身，一记海啸便能改写战局。',
    'gangchilongyu': '称霸激流的传说级水系猛鱼，满口森白钢齿与流线龙鳍令它在湍流中所向披靡。',
    'guailangzhu': '经由高阶培育诞生的黄金虫系猎手，潜行于幽暗密林，擅长以丝网束缚对手后发起迅猛突袭。',
    'xixi': '派派超进化后的清灵水系精灵，通体如晶莹水珠般灵动，擅长操控雨幕与高压水流。',
    'dusuhaibao': '披着魅紫毒雾的传说级海豹精灵，耐力极为惊人，常以剧毒消耗战慢慢瓦解强敌。',
    'lianpaoyu': '炮弹鱼超进化后的重火力水系战将，链式水炮连发威力惊人，是水系道馆试炼中的劲敌。',
    'mogudashi': '蘑菇先锋超进化后的草系智者，菌盖下藏着神秘孢子，精通寄生消耗与稳健防守。',
    'huanxiongjieke': '狸浣熊血脉历经四段锤炼而成的传奇侠盗，披风猎猎、身手矫健，绝技快如疾风。',
    'jiqiaodouxiong': '周年庆典登场的机械格斗熊，齿轮臂铠赋予它撼动山岩的重拳与坚实防御。',
    'duyuer': '高阶毒系培育名宠，身姿轻盈优雅，碧玉般的光泽下暗藏足以令对手措手不及的剧毒绝技。',
    'huofuxiong': '卡福熊超进化后的威武巨熊，力量浑厚、性格豪爽，是普通系中可靠的正面强攻手。',
    'gangdanlulu': '春日欢庆活动中现身的趣致钢系小将，圆润装甲里装满奇思妙想与高能射线装置。',
    'timo': '兼具草系灵气与超能智慧的机敏双系精灵，擅长布下自然陷阱并伺机放出精神强念。',
    'keruika': '诞生于极寒冰原的传说级冰系精灵，身周环绕璀璨冰晶，凌厉寒流可瞬间冻结战场。',
    'lvyanjuxi': '绿岩蜥怪超进化后的丛林巨蜥，背脊覆满坚硬青岩与翠叶鳞甲，攻防一体。',
    'caolongshou': '身躯伟岸的传说级普通系巨兽，粗犷外形下藏着惊人的爆发力与顽强生命力。',
    'qiaobaka': '冰蓝圣焰缭绕双肩的极地雄狮，超能与寒冰交织成凛冽气场，速度与特攻极为出色。',
    'guowangqiaoba': '头戴宝石王冠的乔巴王者形态！呆萌笑容下掌握着强大的「头脑强化」与「超能冰封」。',
    'huotouniu': '由火爆牛高阶血脉培育进化而成的烈焰斗牛，双角燃起炽白火柱，冲锋势不可挡。',
    'zhugeliang': '名震趣丸岛的火系羽扇神将！背后展开炽白赤焰双翼，胸前太极流转，算无遗策、焚天定局。',
    'simayi': '深沉莫测的双系谋略神将！紫黑幽蝶光翼与玄红折扇相映生辉，擅长以暗影与念力掌控全局。',
}

CUSTOM_OBTAIN: dict[str, str] = {
    'xiaoxiaoya': '生态区一绿竹林稀有明雷捕捉，或通过庄园召唤阵（Lv.2+）召唤获得。',
    'meicaolu': '小小芽 Lv.36 升级进化；亦可在传说精灵试炼与庄园高级召唤阵邂逅。',
    'ciligange': '磁力巨蟹使用超进化晶核觉醒，或在赛番市钢烈道馆周边挑战获得。',
    'zhugeliang': '神兽山宿敌试炼或庄园高级召唤阵（Lv.3+）稀有召唤获得。',
    'simayi': '神兽山宿敌试炼或庄园高级召唤阵（Lv.3+）稀有召唤获得。',
}

# 按属性提供无独立异色图时的自然 CSS 滤镜兜底
TYPE_SHINY_FILTER: dict[str, str] = {
    '草': 'hue-rotate(-46deg) saturate(1.26) brightness(1.06)',
    '火': 'hue-rotate(210deg) saturate(1.32) brightness(1.06)',
    '水': 'hue-rotate(55deg) saturate(1.28) brightness(1.06)',
    '电': 'hue-rotate(-28deg) saturate(1.35) brightness(1.08)',
    '飞': 'hue-rotate(125deg) saturate(1.25) brightness(1.07)',
    '毒': 'hue-rotate(-78deg) saturate(1.30) brightness(1.06)',
    '虫': 'hue-rotate(85deg) saturate(1.28) brightness(1.06)',
    '地': 'hue-rotate(-32deg) saturate(1.25) brightness(1.08)',
    '钢': 'hue-rotate(155deg) saturate(1.25) brightness(1.08)',
    '斗': 'hue-rotate(140deg) saturate(1.28) brightness(1.06)',
    '超': 'hue-rotate(-68deg) saturate(1.30) brightness(1.07)',
    '冰': 'hue-rotate(68deg) saturate(1.28) brightness(1.08)',
    '龙': 'hue-rotate(112deg) saturate(1.32) brightness(1.06)',
    '恶': 'hue-rotate(175deg) saturate(1.32) brightness(1.06)',
    '鬼': 'hue-rotate(-115deg) saturate(1.32) brightness(1.07)',
    '普': 'hue-rotate(38deg) saturate(1.26) brightness(1.08)',
    '圣': 'hue-rotate(42deg) saturate(1.30) brightness(1.10)',
}


def parse_existing_v2() -> tuple[dict[str, dict[str, Any]], set[int], set[str], list[tuple[int, str, str]]]:
    """解析 src/data/sprites.ts 与 src/data/fullDexArchive.ts 与 src/data/skills.ts。"""
    st_txt = (ROOT / 'src/data/sprites.ts').read_text(encoding='utf-8')
    v2_map: dict[str, dict[str, Any]] = {}
    v2_dex: set[int] = set()

    # 逐条提取 SPECIES_LIST 中的对象
    pattern = re.compile(
        r"\{\s*id:\s*'([^']+)',\s*spriteKey:\s*'([^']+)',\s*dexId:\s*(\d+),\s*name:\s*'([^']+)'[\s\S]*?"
        r"baseStats:\s*\{\s*hp:\s*(\d+),\s*atk:\s*(\d+),\s*def:\s*(\d+),\s*spatk:\s*(\d+),\s*spdef:\s*(\d+),\s*spd:\s*(\d+)\s*\}[\s\S]*?"
        r"hasShinyAsset:\s*(true|false)",
    )
    for m in pattern.finditer(st_txt):
        sid, skey, dex, name = m.group(1), m.group(2), int(m.group(3)), m.group(4)
        bs = {
            'hp': int(m.group(5)),
            'atk': int(m.group(6)),
            'def': int(m.group(7)),
            'spatk': int(m.group(8)),
            'spdef': int(m.group(9)),
            'spd': int(m.group(10)),
        }
        v2_map[sid] = {
            'id': sid,
            'spriteKey': skey,
            'dexId': dex,
            'name': name,
            'baseStats': bs,
            'hasShinyAsset': m.group(11) == 'true',
        }
        v2_dex.add(dex)

    sk_txt = (ROOT / 'src/data/skills.ts').read_text(encoding='utf-8')
    valid_skills = set(re.findall(r"\{\s*id:\s*'([^']+)',\s*name:\s*'[^']+',\s*type:\s*'[^']+'", sk_txt))

    fda_txt = (ROOT / 'src/data/fullDexArchive.ts').read_text(encoding='utf-8')
    fda_dex = {int(d) for d in re.findall(r"id:\s*(\d+),[^\n]*?playableKey:\s*'[^']+'", fda_txt)}
    v2_missing_fda = sorted(
        (info['dexId'], sid, info['name'])
        for sid, info in v2_map.items()
        if info['dexId'] not in fda_dex
    )
    return v2_map, v2_dex, valid_skills, v2_missing_fda


def clean_alpha(im: Image.Image) -> Image.Image:
    """Alpha 阈值清理：<=10 归零并清空 RGB 防白边，>=250 压实至 255。"""
    arr = np.array(im.convert('RGBA'), dtype=np.uint8)
    a = arr[:, :, 3]
    zero_mask = a <= 10
    arr[zero_mask] = 0
    arr[a >= 250, 3] = 255
    return Image.fromarray(arr, 'RGBA')


def get_alpha_bbox(im: Image.Image) -> tuple[int, int, int, int]:
    arr = np.array(im, dtype=np.uint8)
    ys, xs = np.where(arr[:, :, 3] > 10)
    if len(xs) == 0:
        return (0, 0, im.width, im.height)
    return (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)


def normalize_sprite_rgba(
    im: Image.Image,
    bbox: tuple[int, int, int, int] | None = None,
    size: int = CANVAS_SIZE,
    pad_ratio: float = PAD_RATIO,
    preserve_soft_glow: bool = False,
) -> tuple[Image.Image, float]:
    """
    归一化为 440x440 底部居中锚定透明 RGBA PNG（6% 安全边距，LANCZOS 高清缩放）。
    preserve_soft_glow=True 时保留外发光半透明渐变，仅清理 <=6 的极微噪点。
    """
    if preserve_soft_glow:
        arr = np.array(im.convert('RGBA'), dtype=np.uint8)
        arr[arr[:, :, 3] <= 6] = 0
        arr[arr[:, :, 3] >= 250, 3] = 255
        cleaned = Image.fromarray(arr, 'RGBA')
    else:
        cleaned = clean_alpha(im)

    if bbox is None:
        bbox = get_alpha_bbox(cleaned)
    crop = cleaned.crop(bbox)
    cw, ch = crop.size
    pad = round(size * pad_ratio)
    max_dim = size - 2 * pad
    scale = min(max_dim / max(1, cw), max_dim / max(1, ch))
    nw = max(1, round(cw * scale))
    nh = max(1, round(ch * scale))
    resized = crop.resize((nw, nh), Image.LANCZOS)

    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    px = (size - nw) // 2
    py = size - pad - nh
    canvas.paste(resized, (px, py))

    out_arr = np.array(canvas, dtype=np.uint8)
    thresh = 6 if preserve_soft_glow else 10
    out_arr[out_arr[:, :, 3] <= thresh] = 0
    out_arr[out_arr[:, :, 3] >= 250, 3] = 255

    # 验证四周边框 1px 完全透明
    border_max = int(max(
        out_arr[0, :, 3].max(),
        out_arr[-1, :, 3].max(),
        out_arr[:, 0, 3].max(),
        out_arr[:, -1, 3].max(),
    ))
    assert border_max == 0, f'Normalized sprite touched border! max_alpha={border_max}'
    alpha_zero_pct = float((out_arr[:, :, 3] == 0).mean() * 100.0)
    assert alpha_zero_pct >= 15.0, f'Sprite alpha_zero_pct too low: {alpha_zero_pct:.1f}%'
    return Image.fromarray(out_arr, 'RGBA'), round(alpha_zero_pct, 1)


def normalize_pair(
    norm_path: Path,
    shiny_path: Path | None,
) -> tuple[Image.Image, float, Image.Image | None, float | None]:
    """若普通与异色同尺寸，共享联合 bbox 确保切换五品异色时像素严格对齐。"""
    im_n = clean_alpha(Image.open(norm_path))
    if shiny_path is None:
        out_n, az_n = normalize_sprite_rgba(im_n)
        return out_n, az_n, None, None

    im_s = clean_alpha(Image.open(shiny_path))
    if im_n.size == im_s.size:
        bn = get_alpha_bbox(im_n)
        bs = get_alpha_bbox(im_s)
        union = (min(bn[0], bs[0]), min(bn[1], bs[1]), max(bn[2], bs[2]), max(bn[3], bs[3]))
        out_n, az_n = normalize_sprite_rgba(im_n, bbox=union)
        out_s, az_s = normalize_sprite_rgba(im_s, bbox=union)
    else:
        out_n, az_n = normalize_sprite_rgba(im_n)
        out_s, az_s = normalize_sprite_rgba(im_s)
    return out_n, az_n, out_s, az_s


def extract_zhuge_and_sima(jpg_path: Path) -> tuple[Image.Image, Image.Image]:
    """
    从 tb_3273132253_2.jpg (657x421 纯白底官方双人立绘) 无损连通域分离 + 外发光白底反混合提取
    诸葛亮 (左, 保留所有悬浮小火星) 与 司马懿 (右, 水平镜像使其与其他精灵一致面向右方 →)。
    """
    im = Image.open(jpg_path).convert('RGB')
    arr = np.array(im)[:348, :, :]  # 裁去底部文字「诸葛亮 / 司马懿 / 9月6日…」
    h, w, _ = arr.shape
    fg = arr.min(axis=2) < 245

    labels = np.zeros((h, w), dtype=np.int32)
    cur = 0
    comps: list[tuple[int, int, int, int, int, int]] = []
    for y in range(h):
        for x in range(w):
            if fg[y, x] and labels[y, x] == 0:
                cur += 1
                q: deque[tuple[int, int]] = deque([(y, x)])
                labels[y, x] = cur
                cnt = 0
                minx = maxx = x
                miny = maxy = y
                while q:
                    cy, cx = q.popleft()
                    cnt += 1
                    if cx < minx: minx = cx
                    if cx > maxx: maxx = cx
                    if cy < miny: miny = cy
                    if cy > maxy: maxy = cy
                    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and fg[ny, nx] and labels[ny, nx] == 0:
                            labels[ny, nx] = cur
                            q.append((ny, nx))
                comps.append((cnt, cur, minx, miny, maxx, maxy))

    comps.sort(reverse=True)
    assert len(comps) >= 2 and comps[0][0] > 20000 and comps[1][0] > 20000, 'Expected 2 disconnected main sprites'
    left_c, right_c = sorted(comps[:2], key=lambda t: t[2])
    zgl_id, smy_id = left_c[1], right_c[1]

    def cut_one(exclude_id: int, bbox: tuple[int, int, int, int], pad: int = 4) -> Image.Image:
        minx, miny, maxx, maxy = bbox
        x0, y0 = max(0, minx - pad), max(0, miny - pad)
        x1, y1 = min(w, maxx + pad + 1), min(h, maxy + pad + 1)
        rgb = arr[y0:y1, x0:x1].astype(np.float32)
        ch, cw, _ = rgb.shape
        # 仅擦除另一位主将主体，完整保留自身附近悬浮火星
        other = labels[y0:y1, x0:x1] == exclude_id
        rgb[other] = 255.0

        white_seed = rgb.min(axis=2) >= 246
        ext = np.zeros((ch, cw), dtype=bool)
        q: deque[tuple[int, int]] = deque()
        for x in range(cw):
            if white_seed[0, x] and not ext[0, x]:
                ext[0, x] = True; q.append((0, x))
            if white_seed[ch - 1, x] and not ext[ch - 1, x]:
                ext[ch - 1, x] = True; q.append((ch - 1, x))
        for y in range(ch):
            if white_seed[y, 0] and not ext[y, 0]:
                ext[y, 0] = True; q.append((y, 0))
            if white_seed[y, cw - 1] and not ext[y, cw - 1]:
                ext[y, cw - 1] = True; q.append((y, cw - 1))
        while q:
            cy, cx = q.popleft()
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = cy + dy, cx + dx
                if 0 <= ny < ch and 0 <= nx < cw and not ext[ny, nx] and white_seed[ny, nx]:
                    ext[ny, nx] = True
                    q.append((ny, nx))

        # 外缘 10px 柔光带反混合去白底（绝不穿透深色描边进入白色羽翼内部）
        alpha = np.where(ext, 0.0, 1.0)
        out_rgb = rgb.copy()
        glow_band = np.zeros((ch, cw), dtype=bool)
        dist = np.full((ch, cw), 99, dtype=np.int16)
        q2: deque[tuple[int, int]] = deque()
        ys_e, xs_e = np.where(ext)
        for y, x in zip(ys_e.tolist(), xs_e.tolist()):
            dist[y, x] = 0
            q2.append((y, x))
        while q2:
            cy, cx = q2.popleft()
            d = int(dist[cy, cx])
            if d >= 10:
                continue
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = cy + dy, cx + dx
                if 0 <= ny < ch and 0 <= nx < cw and dist[ny, nx] > d + 1:
                    if float(rgb[ny, nx].min()) > 140.0:
                        dist[ny, nx] = d + 1
                        glow_band[ny, nx] = True
                        q2.append((ny, nx))

        ys_g, xs_g = np.where(glow_band & (~ext))
        for y, x in zip(ys_g.tolist(), xs_g.tolist()):
            c = rgb[y, x]
            a = float(np.clip((255.0 - float(c.min())) / 150.0, 0.0, 1.0))
            if a < 0.04:
                alpha[y, x] = 0.0
                out_rgb[y, x] = 0.0
            else:
                alpha[y, x] = a
                out_rgb[y, x] = np.clip((c - 255.0 * (1.0 - a)) / a, 0.0, 255.0)

        rgba = np.zeros((ch, cw, 4), dtype=np.uint8)
        rgba[:, :, :3] = np.clip(out_rgb, 0, 255).astype(np.uint8)
        rgba[:, :, 3] = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
        return Image.fromarray(rgba, 'RGBA')

    zgl = cut_one(smy_id, left_c[2:])
    smy = cut_one(zgl_id, right_c[2:])
    # 司马懿原图朝左站位与诸葛亮对峙，镜像后与其他精灵一致默认面朝右侧 (→)
    smy = smy.transpose(Image.FLIP_LEFT_RIGHT)
    return zgl, smy


def parse_star_tier(label: str) -> dict[str, Any]:
    m = re.match(r'(青铜|白银|黄金)([123])星', label.strip())
    assert m, f'Unexpected starTier label: {label}'
    metal_map = {'青铜': 'bronze', '白银': 'silver', '黄金': 'gold'}
    metal = metal_map[m.group(1)]
    stars = int(m.group(2))
    return {'metal': metal, 'stars': stars, 'label': f'{m.group(1)}{stars}星'}


def target_final_bst(metal: str, stars: int, is_mega: bool, is_legend: bool, dex_id: int) -> int:
    """
    严格贴合 V3 星级种族值区间：
      bronze 1★: 330~370 | bronze 2-3★: 420~468
      silver 1-3★: 495~560 | gold 1-2★: 575~640
    """
    jitter = ((dex_id * 17 + 7) % 19) - 9  # -9 .. +9 确定性微调，避免千篇一律
    if metal == 'bronze':
        base = {1: 350, 2: 428, 3: 454}[stars]
        return max(320, min(470, base + jitter // 2))
    if metal == 'silver':
        base = {1: 502, 2: 526, 3: 546}[stars]
        if is_mega:
            base += 10
        if is_legend:
            base += 10
        return max(490, min(560, base + jitter // 2))
    # gold
    base = {1: 588, 2: 622, 3: 640}[stars]
    if is_mega:
        base += 8
    if is_legend:
        base += 8
    return max(570, min(640, base + jitter // 2))


def allocate_stats(bst: int, archetype: str, dex_id: int) -> dict[str, int]:
    weights = list(ARCHETYPES.get(archetype, ARCHETYPES['balanced']))
    keys = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd']
    # 微小确定性扰动（±0.006）让同原型物种更有个性
    for i in range(6):
        delta = (((dex_id * 31 + i * 13) % 13) - 6) * 0.001
        weights[i] += delta
    tot_w = sum(weights)
    raw = [max(38, min(136, round(bst * (w / tot_w)))) for w in weights]
    return dict(zip(keys, raw))


def stats_to_radar(bs: dict[str, int]) -> dict[str, float]:
    return {
        k: round(max(0.26, min(0.95, bs[k] / RADAR_SCALE)), 3)
        for k in ('hp', 'atk', 'def', 'spatk', 'spdef', 'spd')
    }


def scale_down_stats(target: dict[str, int], ratio: float, min_drop: int = 8) -> dict[str, int]:
    return {
        k: max(36, min(target[k] - min_drop, round(target[k] * ratio)))
        for k in ('hp', 'atk', 'def', 'spatk', 'spdef', 'spd')
    }


def pick_recommended_nature(bs: dict[str, int]) -> str:
    # 严格复用 src/data/sprites.ts 验证过的四种性格名：固执 / 谨慎 / 大胆 / 淘气
    if bs['atk'] >= bs['spatk'] + 8:
        return '固执'
    if bs['spatk'] >= bs['atk'] + 8:
        return '谨慎'
    if bs['def'] >= max(bs['atk'], bs['spatk']) - 2:
        return '大胆'
    if bs['spd'] >= max(bs['atk'], bs['spatk']):
        return '淘气'
    return '固执' if bs['atk'] >= bs['spatk'] else '谨慎'


def build_learnset(
    slug: str,
    types: list[str],
    bs: dict[str, int],
    is_final: bool,
    is_legend_or_mega: bool,
    valid_skills: set[str],
) -> list[dict[str, Any]]:
    """
    生成 7~9 招升级技能表，严格满足：
      - 全部 skillId 存在于 src/data/skills.ts
      - 无重复 skillId
      - lv1 >= 2, lv5 >= 3, lv12 >= 4（匹配 scripts/test-engine.ts 强校验）
      - 覆盖单/双属性 + 合适前期普通/辅助招式
    """
    if slug in CUSTOM_LEARNSETS:
        ls = [{'level': lv, 'skillId': sid} for lv, sid in CUSTOM_LEARNSETS[slug]]
    else:
        t1 = types[0]
        t2 = types[1] if len(types) > 1 else None
        p1 = TYPE_SKILL_POOLS[t1]
        p2 = TYPE_SKILL_POOLS[t2] if t2 else None
        is_phys = bs['atk'] >= bs['spatk']
        is_tank = (bs['def'] + bs['spdef']) >= (bs['atk'] + bs['spatk']) + 12

        chosen: list[str] = []

        def add_first(cands: list[str]) -> None:
            for c in cands:
                if c in valid_skills and c not in chosen:
                    chosen.append(c)
                    return

        # 1) Lv.1 招式 A（主属性初阶）
        add_first(p1['early'])
        # 2) Lv.1 招式 B（副属性初阶 或 普通系基础技）
        if p2:
            add_first(p2['early'])
        else:
            add_first(['zhuanao', 'zhuangji'] if is_phys else ['zhuangji', 'jisu_shexian'])
        # 3) Lv.5 招式（主属性第二初阶 / 辅助技 / 普通先制）
        add_first(p1['early'] + p1['util'] + (['jisu_shexian'] if not is_phys else ['zhuanao']))
        # 4) Lv.10~12 招式（主属性变化技或护盾/蓄气）
        if is_tank:
            add_first(p1['util'] + ['hudun', 'picao_rouhou'])
        else:
            add_first(p1['util'] + (['xuqi', 'ningshen'] if is_phys else ['ningshen', 'hudun']))
        # 5) Lv.18 招式（副属性变化/中阶 或 主属性中阶）
        if p2:
            add_first(p2['util'] + p2['mid'])
        else:
            add_first(p1['mid'] + ['chelun_zhua', 'ziwo_fuyuan'])
        # 6) Lv.26 招式（主属性中阶主力）
        add_first(p1['mid'] + p1['high'])
        # 7) Lv.34 招式（副属性中/高阶 或 主属性第二辅助/高阶）
        if p2:
            add_first(p2['mid'] + p2['high'])
        else:
            add_first(p1['util'] + p1['high'] + ['ziwo_fuyuan', 'chelun_zhua'])
        # 8) Lv.42（终阶/传说/单阶必带高阶大招）
        if is_final:
            add_first(p1['high'])
        # 9) Lv.50（传说/超进化/双系终阶再加一招收尾大招）
        if is_final and (is_legend_or_mega or p2):
            if p2:
                add_first(p2['high'] + p1['high'])
            else:
                add_first(p1['high'] + ['shanggu_xuemai', 'ziwo_fuyuan'])

        level_slots = [1, 1, 5, 10, 18, 25, 33, 42, 50]
        ls = [{'level': level_slots[i], 'skillId': sid} for i, sid in enumerate(chosen[: len(level_slots)])]

    # 强断言校验
    seen: set[str] = set()
    for e in ls:
        sid = e['skillId']
        assert sid in valid_skills, f'{slug}: invalid skillId {sid}'
        assert sid not in seen, f'{slug}: duplicate skillId {sid}'
        seen.add(sid)
    assert len(ls) >= 6, f'{slug}: learnset too short ({len(ls)})'
    assert sum(1 for e in ls if e['level'] <= 1) >= 2, f'{slug}: <2 lv1 moves'
    assert sum(1 for e in ls if e['level'] <= 5) >= 3, f'{slug}: <3 lv5 moves'
    assert sum(1 for e in ls if e['level'] <= 12) >= 4, f'{slug}: <4 lv12 moves'
    return ls


def make_bio_and_obtain(
    slug: str,
    name: str,
    types: list[str],
    star_label: str,
    note: str | None,
    evolves_from_name: str | None,
    evolves_to_name: str | None,
    evolve_lv: int | None,
    is_mega: bool,
    is_legend: bool,
    archetype: str,
) -> tuple[str, str]:
    type_str = '·'.join(types)
    role_desc = {
        'phys_fast': '身手迅捷、擅长抢占先机打出连击',
        'phys_bruiser': '体魄强健、近战爆发力十分可观',
        'phys_tank': '甲壳厚实、能在前排稳健抵挡猛攻',
        'sp_fast': '灵动飘逸、擅长以高速特攻压制对手',
        'sp_caster': '元素亲和力出众、特攻招式威力不俗',
        'sp_tank': '韧性十足、精于持久消耗与元素防御',
        'balanced': '六维发展均衡、适应多种对战阵容',
        'mixed_ace': '物攻与特攻俱佳、临场战术变化丰富',
        'deer_grace': '优雅迅捷、兼具强力特攻与自然续航',
    }.get(archetype, '潜力充沛、深受少年训练师喜爱')

    if slug in CUSTOM_BIOS:
        bio = CUSTOM_BIOS[slug]
    elif is_mega and evolves_from_name:
        bio = f'由{evolves_from_name}突破觉醒而成的{type_str}系超进化形态，{role_desc}。'
    elif is_legend:
        bio = f'声名远扬的传说级{type_str}系精灵，拥有{star_label}资质，{role_desc}。'
    elif note and '繁殖' in note:
        bio = f'凝聚高阶培育血脉的稀有{type_str}系精灵，{role_desc}。'
    elif evolves_from_name and evolves_to_name:
        bio = f'{evolves_from_name}的成长进阶形态，{type_str}系能量日渐凝实，{role_desc}，历练后可进一步进化为{evolves_to_name}。'
    elif evolves_from_name:
        bio = f'{evolves_from_name}历练进化后的强力{type_str}系形态，{role_desc}。'
    elif evolves_to_name:
        bio = f'充满活力的{type_str}系幼阶精灵，{role_desc}，精心培育后可进化为{evolves_to_name}。'
    else:
        bio = f'个性鲜明的{star_label}{type_str}系精灵，{role_desc}，是冒险旅途中的得力伙伴。'

    if slug in CUSTOM_OBTAIN:
        obtain = CUSTOM_OBTAIN[slug]
    elif evolves_from_name and is_mega:
        obtain = f'{evolves_from_name}觉醒超进化，或于庄园高级召唤阵邂逅。'
    elif evolves_from_name and slug not in ('xiakuku', 'tingjianjing', 'xixi', 'lianpaoyu', 'mogudashi', 'huofuxiong', 'lvyanjuxi'):
        # 若前阶已在可玩池内则写升级进化，否则写野外/召唤阵
        obtain = f'由{evolves_from_name}升级进化；亦可在对应生态区域或庄园召唤阵遇见。'
    elif note and '繁殖' in note:
        obtain = f'小屋孵蛋室高阶培育（{note}），或通过庄园召唤阵稀有召唤获得。'
    elif is_legend:
        obtain = '传说精灵试炼挑战、神兽领域外围探索或庄园高级召唤阵获得。'
    elif '冰' in types:
        obtain = '生态区二冰雪洞穴明雷捕捉，或通过庄园召唤阵获得。'
    elif '草' in types or '虫' in types:
        obtain = '生态区一绿竹林或春雷市周边明雷捕捉，亦可通过庄园召唤阵获得。'
    elif '水' in types:
        obtain = '扇贝镇、15 号公路温泉周边明雷捕捉，或通过庄园召唤阵获得。'
    elif '钢' in types or '电' in types:
        obtain = '赛番市钢烈道馆周边或春雷市明雷捕捉，亦可通过庄园召唤阵获得。'
    elif '火' in types or '龙' in types or '恶' in types or '鬼' in types:
        obtain = '神兽领域外围、七节镇幻梦空间或庄园召唤阵获得。'
    else:
        obtain = '11 号公路、蓝星镇、七节镇或 15 号公路明雷探索，及庄园召唤阵获得。'

    # 严格禁词与裸 Markdown 断言
    for label, txt in (('bio', bio), ('obtainTip', obtain)):
        assert '**' not in txt and '`' not in txt, f'Markdown found in {slug}.{label}: {txt}'
        assert not FORBIDDEN_META_RE.search(txt), f'Forbidden meta token in {slug}.{label}: {txt}'
    return bio, obtain


def estimate_weight_height(dex_id: int, is_final: bool, is_mega: bool, is_legend: bool, types: list[str]) -> tuple[float, float]:
    h_base = 0.65 if not is_final else 1.45
    w_base = 11.0 if not is_final else 46.0
    if is_mega or is_legend:
        h_base += 0.45
        w_base += 28.0
    if any(t in types for t in ('钢', '地', '龙')):
        w_base *= 1.45
    elif any(t in types for t in ('飞', '虫', '鬼', '超')):
        w_base *= 0.72
    jitter = ((dex_id * 23) % 11) - 5
    height = round(max(0.4, h_base + jitter * 0.06), 1)
    weight = round(max(3.5, w_base + jitter * (1.2 if not is_final else 3.8)), 1)
    return weight, height


def estimate_catch_and_exp(metal: str, stars: int, is_final: bool, is_legend: bool, is_mega: bool) -> tuple[int, int]:
    if is_legend or is_mega:
        catch = 25 if metal == 'gold' else 35
    elif not is_final:
        catch = {'bronze': 170, 'silver': 120, 'gold': 75}[metal]
    else:
        catch = {'bronze': 95, 'silver': 65, 'gold': 40}[metal]

    if not is_final:
        exp = {'bronze': 76, 'silver': 98, 'gold': 126}[metal] + stars * 8
    else:
        exp = {'bronze': 148, 'silver': 186, 'gold': 232}[metal] + stars * 14
        if is_mega or is_legend:
            exp += 24
    return catch, exp


def render_contact_sheet(
    tiles: list[tuple[str, str, Path]],
    out_path: Path,
    cols: int = 6,
    rows: int = 5,
    tile_w: int = 240,
    tile_h: int = 264,
) -> None:
    """绘制高对比度棋盘格 QA 验收图（粗黑漫风底栏 + 系统中文黑体标注）。"""
    font_path = '/System/Library/Fonts/STHeiti Medium.ttc'
    try:
        font_main = ImageFont.truetype(font_path, 16)
        font_sub = ImageFont.truetype(font_path, 12)
        font_hdr = ImageFont.truetype(font_path, 22)
    except Exception:
        font_main = ImageFont.load_default()
        font_sub = font_main
        font_hdr = font_main

    hdr_h = 46
    canvas = Image.new('RGB', (cols * tile_w, hdr_h + rows * tile_h), (27, 9, 4))
    draw = ImageDraw.Draw(canvas)
    draw.text(
        (18, 11),
        '《少年精灵王》V3 原版透明 RGBA 批量导入 QA 验收图（6×5 = 30 格 · 440×440 底部居中 · 棋盘格透明度核验）',
        fill=(255, 224, 110),
        font=font_hdr,
    )

    # 预构建单格棋盘格背景
    chk_h = tile_h - 44
    yy, xx = np.indices((chk_h, tile_w))
    chk_pat = np.where(((xx // 14 + yy // 14) % 2) == 0, 236, 198).astype(np.uint8)
    chk_rgb = np.stack([chk_pat, chk_pat, chk_pat], axis=-1)
    chk_im = Image.fromarray(chk_rgb, 'RGB')

    for idx, (title, sub, img_path) in enumerate(tiles[: cols * rows]):
        r, c = divmod(idx, cols)
        x0 = c * tile_w
        y0 = hdr_h + r * tile_h
        canvas.paste(chk_im, (x0, y0))

        im = Image.open(img_path).convert('RGBA')
        disp = im.copy()
        disp.thumbnail((tile_w - 16, chk_h - 10), Image.LANCZOS)
        px = x0 + (tile_w - disp.width) // 2
        py = y0 + chk_h - 4 - disp.height
        canvas.paste(disp, (px, py), disp)

        # 前 3 格明星高亮金框（#338 小小芽 / #339 美草鹿 / #339 美草鹿异色）
        border_col = (255, 196, 36) if idx < 3 else (27, 9, 4)
        border_w = 3 if idx < 3 else 1
        draw.rectangle([x0, y0, x0 + tile_w - 1, y0 + tile_h - 1], outline=border_col, width=border_w)
        draw.rectangle([x0, y0 + chk_h, x0 + tile_w - 1, y0 + tile_h - 1], fill=(27, 9, 4))
        draw.text((x0 + 8, y0 + chk_h + 4), title, fill=(255, 240, 178) if idx < 3 else (255, 250, 238), font=font_main)
        draw.text((x0 + 8, y0 + chk_h + 24), sub, fill=(168, 224, 186), font=font_sub)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, quality=92, optimize=True)


def ts_str(s: str) -> str:
    return "'" + s.replace('\\', '\\\\').replace("'", "\\'").replace('\n', '\\n') + "'"


def format_species_ts(sp: dict[str, Any]) -> str:
    types_ts = ', '.join(ts_str(t) for t in sp['types'])
    st = sp['starTier']
    rr = sp['radarRatios']
    bs = sp['baseStats']
    ls = ', '.join(f"{{ level: {e['level']}, skillId: {ts_str(e['skillId'])} }}" for e in sp['learnset'])

    lines = [
        '  {',
        f"    id: {ts_str(sp['id'])},",
        f"    spriteKey: {ts_str(sp['spriteKey'])},",
        f"    dexId: {sp['dexId']},",
        f"    name: {ts_str(sp['name'])},",
        f"    types: [{types_ts}],",
        f"    starTier: {{ metal: {ts_str(st['metal'])}, stars: {st['stars']}, label: {ts_str(st['label'])} }},",
        f"    radarRatios: {{ hp: {rr['hp']}, atk: {rr['atk']}, def: {rr['def']}, spatk: {rr['spatk']}, spdef: {rr['spdef']}, spd: {rr['spd']} }},",
        f"    baseStats: {{ hp: {bs['hp']}, atk: {bs['atk']}, def: {bs['def']}, spatk: {bs['spatk']}, spdef: {bs['spdef']}, spd: {bs['spd']} }},",
    ]
    if sp.get('evolvesTo'):
        lines.append(f"    evolvesTo: {ts_str(sp['evolvesTo'])},")
        lines.append(f"    evolveLevel: {sp['evolveLevel']},")
    lines.append(f"    baseStageId: {ts_str(sp['baseStageId'])},")
    if sp.get('isMega'):
        lines.append('    isMega: true,')
    if sp.get('isLegendary'):
        lines.append('    isLegendary: true,')
    lines.extend([
        f"    learnset: [{ls}],",
        f"    catchRate: {sp['catchRate']},",
        f"    expYield: {sp['expYield']},",
        f"    weightKg: {sp['weightKg']},",
        f"    heightM: {sp['heightM']},",
        f"    bio: {ts_str(sp['bio'])},",
        f"    obtainTip: {ts_str(sp['obtainTip'])},",
        f"    recommendedNature: {ts_str(sp['recommendedNature'])},",
        f"    hasShinyAsset: {'true' if sp['hasShinyAsset'] else 'false'},",
    ])
    if sp.get('shinyTintFilter'):
        lines.append(f"    shinyTintFilter: {ts_str(sp['shinyTintFilter'])},")
    if sp.get('shinyNote'):
        lines.append(f"    shinyNote: {ts_str(sp['shinyNote'])},")
    lines.append('  },')
    return '\n'.join(lines)


def build_route_encounter_pools(all_new: list[dict[str, Any]]) -> dict[str, list[str]]:
    """为 14 张地图与庄园召唤阵构建主题化野外/召唤池推荐。"""
    by_id = {s['id']: s for s in all_new}
    pools: dict[str, list[str]] = {
        # 新手/早期公路：青铜初阶萌宠
        'route11': ['baibaicao', 'haqicao', 'linglingmie', 'feiyinu', 'akuyao', 'heizichong'],
        # 扇贝镇（水/海滨幻梦捕捉）
        'shanbei': ['haidanwan', 'tianer', 'youshuiyi', 'cihaidan'],
        # 蓝星镇（普通/草/格斗幻梦捕捉）
        'lanxing': ['linglingmie', 'xiaojiejie', 'huanxiongbaobao2', 'xiaocaoshou'],
        # 七节镇（超能/毒/火幻梦捕捉）
        'qijie': ['xiaolingtong', 'lingling', 'dukuoyu', 'qijiaochong', 'wasiqiu', 'dumate'],
        # 春雷市（电/钢/飞）
        'chunlei': ['dianmiemie', 'dianlili', 'kongka', 'gangdanlulu'],
        # 15 号公路露天温泉（水/火/地/草中阶）
        'route15': ['haizeer', 'jushuiyi', 'huoguanma', 'luni', 'wapianlong', 'xixi', 'caihongma', 'duwoniu'],
        # 生态区一 · 绿竹林（草/虫/毒/格斗高异色率！含重点 #338 小小芽！）
        'eco_bamboo': [
            'xiaoxiaoya', 'momohua', 'liuliuhua', 'mogudashi', 'lvyanjuxi',
            'cuidada', 'caiqichong', 'xiaoyanzhu2', 'xiaoguaichong', 'duxiaoyu',
            'xiongmaodaxia', 'xiaoduxie', 'numuxie', 'timo',
        ],
        # 生态区二 · 冰雪洞穴（冰/超/水/钢高异色率）
        'eco_ice': [
            'chenchen', 'bingka', 'keruika', 'qiaobaka', 'guowangqiaoba',
            'tingjianjing', 'lianpaoyu', 'kuangyaoyu', 'duzhuzhu',
        ],
        # 赛番市 · 钢烈道馆外围（钢/斗/地/电高阶）
        'gym_steel': [
            'ciligange', 'jixiewuduxie', 'jiqiaodouxiong', 'duonuo',
            'jingdianlingyang', 'jiejieta', 'huofuxiong', 'gangdanlulu',
        ],
        # 神兽领域 · 神兽山（龙/恶/鬼/火/飞高阶与传说）
        'shenshou': [
            'jiedi', 'jienuosi', 'youmolong', 'moyanlong', 'zhenyadi', 'zhenyaqi',
            'yanyan', 'rubi', 'lulu', 'xiaobaijiao', 'lima', 'xiaofenghuo',
            'xiakuku', 'meicaolu',
        ],
        # 庄园召唤阵 Lv.1（青铜3星为主 + 基础双阶段初阶）
        'manor_summon_lv1': [
            s['id'] for s in all_new
            if s['starTier']['metal'] == 'bronze' and s.get('evolvesTo')
        ] + [
            'duwoniu', 'dukuyao', 'cihaidan', 'momohua', 'numuxie',
            'huoguanma', 'tonglingxiao', 'jiejieta', 'haizeer',
            'linglingyang', 'liuliuhua', 'jushuiyi', 'wapianlong', 'feiyibao',
        ],
        # 庄园召唤阵 Lv.2（白银 1~3 星 + 重点小小芽/超进化形态）
        'manor_summon_lv2': [
            s['id'] for s in all_new
            if s['starTier']['metal'] == 'silver' and not s.get('isLegendary')
        ],
        # 庄园召唤阵 Lv.3（黄金 1~2 星非终极神将 + 全部可进化黄金幼体）
        'manor_summon_lv3': [
            s['id'] for s in all_new
            if s['starTier']['metal'] == 'gold' and not s.get('isLegendary')
        ] + ['xiaoxiaoya'],
        # 庄园传说/神将祈愿池（全部传说精灵 + 宿敌神将诸葛亮/司马懿）
        'manor_summon_legend': [
            s['id'] for s in all_new
            if s.get('isLegendary')
        ],
    }
    # 去重并校验 100% 合法
    cleaned: dict[str, list[str]] = {}
    for k, arr in pools.items():
        uniq: list[str] = []
        for sid in arr:
            assert sid in by_id, f'Pool {k} has unknown speciesId {sid}'
            if sid not in uniq:
                uniq.append(sid)
        cleaned[k] = uniq
    return cleaned


def main() -> None:
    p462 = json.loads((ROOT / 'research/spec/pokedex_462_status.json').read_text(encoding='utf-8'))
    sp_by_dex = {s['dexNo']: s for s in p462['species']}
    v2_map, v2_dex, valid_skills, v2_missing_fda = parse_existing_v2()

    # 保护所有已存在的 V2 精灵文件（绝不覆盖！）
    protected_v2_files: set[str] = set()
    for info in v2_map.values():
        k = info['spriteKey']
        protected_v2_files.add(f'{k}.png')
        protected_v2_files.add(f'{k}_hurt.png')
        protected_v2_files.add(f'{k}_shiny_hurt.png')
        if info['hasShinyAsset']:
            protected_v2_files.add(f'{k}_shiny.png')

    # 验证零 slug / dexId 碰撞
    slug_values = list(DEX_TO_SLUG.values()) + ['zhugeliang', 'simayi']
    assert len(slug_values) == len(set(slug_values)), 'Duplicate slug in DEX_TO_SLUG!'
    for s in slug_values:
        assert s not in v2_map, f'Slug collision with V2 sprites.ts: {s}'
    for d in DEX_TO_SLUG:
        assert d not in v2_dex, f'dexId collision with V2 sprites.ts: {d}'

    # 构建 93 只原生透明 RGBA 文件清单
    ready_by_dex = {r['dexNo']: r for r in p462['readyToImportRgbaSpeciesNotInV2']}
    native_entries: list[dict[str, Any]] = []

    for dex_id in sorted(DEX_TO_SLUG.keys()):
        slug = DEX_TO_SLUG[dex_id]
        sp_meta = sp_by_dex[dex_id]
        if dex_id == 250:
            # 拆出 #250 小毒蝎（机械剧毒蝎）初阶原版透明图 p1
            norm_file = '7k_627845_p1_机械五毒蝎_62b628.png'
            shiny_file = None
        elif dex_id == 251:
            # #251 机械五毒蝎使用高清二阶原版透明图 thumb (279x306)
            norm_file = '7k_627845_thumb_机械五毒蝎_e4f52b.png'
            shiny_file = None
        else:
            r = ready_by_dex[dex_id]
            norm_file = r['rgbaNormal']
            shiny_file = r.get('rgbaShiny')

        assert norm_file and (RGBA_SRC_DIR / norm_file).exists(), f'Missing normal file for #{dex_id}: {norm_file}'
        if shiny_file:
            assert (RGBA_SRC_DIR / shiny_file).exists(), f'Missing shiny file for #{dex_id}: {shiny_file}'

        out_norm_name = f'{slug}.png'
        assert out_norm_name not in protected_v2_files, f'Refusing to overwrite protected V2 file: {out_norm_name}'
        out_shiny_name = f'{slug}_shiny.png' if shiny_file else None
        if out_shiny_name:
            assert out_shiny_name not in protected_v2_files, f'Refusing to overwrite protected V2 file: {out_shiny_name}'

        out_n, az_n, out_s, az_s = normalize_pair(
            RGBA_SRC_DIR / norm_file,
            (RGBA_SRC_DIR / shiny_file) if shiny_file else None,
        )
        out_n.save(SPRITE_OUT_DIR / out_norm_name, format='PNG', optimize=True)
        if out_s is not None and out_shiny_name is not None:
            out_s.save(SPRITE_OUT_DIR / out_shiny_name, format='PNG', optimize=True)

        native_entries.append({
            'dexId': dex_id,
            'slug': slug,
            'name': DISPLAY_NAME_OVERRIDES.get(dex_id, sp_meta['name']),
            'types': list(sp_meta['types']),
            'starTier': parse_star_tier(sp_meta['starTier']),
            'note': sp_meta.get('note'),
            'evolvesFromRaw': sp_meta.get('evolvesFrom'),
            'isMega': bool(sp_meta.get('isMega')),
            'isLegendary': bool(
                (sp_meta.get('note') and '传说精灵' in sp_meta['note'])
                or dex_id == 99  # 夏库库为神兽超进化
            ),
            'archivedBaseStats': sp_meta.get('baseStats'),
            'archivedRadar': sp_meta.get('radarRatios'),
            'hasShinyAsset': out_s is not None,
            'normSource': norm_file,
            'shinySource': shiny_file,
            'alphaZeroPct': az_n,
            'shinyAlphaZeroPct': az_s,
        })

    # 计算完整进化链 baseStageId（沿 EVO_LINKS 反向溯源）
    prev_of: dict[str, str] = {}
    for src, (dst, _lv) in EVO_LINKS.items():
        prev_of[dst] = src

    def find_base_stage(slug: str) -> str:
        if slug in BASE_STAGE_OVERRIDES:
            return BASE_STAGE_OVERRIDES[slug]
        cur = slug
        while cur in prev_of:
            cur = prev_of[cur]
        return cur

    # 先确定每个终阶/锚点物种的 baseStats，再向下反推初阶，确保每次进化六维严格正向提升！
    entry_by_slug = {e['slug']: e for e in native_entries}
    computed_stats: dict[str, dict[str, int]] = {}
    computed_radar: dict[str, dict[str, float]] = {}

    # 1) 归档实测种族值（#099 夏库库, #367 国王乔巴）
    for e in native_entries:
        if e['archivedBaseStats']:
            abs_d = e['archivedBaseStats']
            bs = {k: int(abs_d[k]) for k in ('hp', 'atk', 'def', 'spatk', 'spdef', 'spd')}
            computed_stats[e['slug']] = bs
            if e['archivedRadar']:
                ar = e['archivedRadar']
                computed_radar[e['slug']] = {k: round(float(ar[k]), 3) for k in ('hp', 'atk', 'def', 'spatk', 'spdef', 'spd')}
            else:
                computed_radar[e['slug']] = stats_to_radar(bs)

    # 2) #261 磁力钢颚：严格高于 V2 cilijuxie (hp94 atk89 def103 spatk86 spdef96 spd84, BST=552)
    cili = v2_map['cilijuxie']['baseStats']
    computed_stats['ciligange'] = {
        'hp': cili['hp'] + 10,
        'atk': cili['atk'] + 11,
        'def': cili['def'] + 15,
        'spatk': cili['spatk'] + 8,
        'spdef': cili['spdef'] + 10,
        'spd': cili['spd'] + 8,
    }  # BST = 614 (+62 gain, every stat strictly > cilijuxie!)

    # 3) 全部新终阶物种（无 evolvesTo）
    for e in native_entries:
        slug = e['slug']
        if slug in computed_stats or slug in EVO_LINKS:
            continue
        st = e['starTier']
        bst = target_final_bst(st['metal'], st['stars'], e['isMega'], e['isLegendary'], e['dexId'])
        arch = SLUG_ARCHETYPE.get(slug, 'balanced')
        computed_stats[slug] = allocate_stats(bst, arch, e['dexId'])

    # 4) 逆拓扑序为所有 pre-evo 分配严格低于后阶的 baseStats
    def resolve_stats(slug: str) -> dict[str, int]:
        if slug in computed_stats:
            return computed_stats[slug]
        if slug in v2_map:
            return v2_map[slug]['baseStats']
        dst, _ = EVO_LINKS[slug]
        dst_bs = resolve_stats(dst)
        # 计算整条链长度决定缩放比
        # 4段浣熊链用更平缓的 0.84，3段用 0.80，2段用 0.74
        chain_len = 1
        c = find_base_stage(slug)
        while c in EVO_LINKS:
            c = EVO_LINKS[c][0]
            chain_len += 1
        ratio = 0.84 if chain_len >= 4 else (0.79 if chain_len == 3 else 0.74)
        bs = scale_down_stats(dst_bs, ratio, min_drop=8)
        computed_stats[slug] = bs
        return bs

    for e in native_entries:
        resolve_stats(e['slug'])

    # 构建完整 native SpeciesDef 字典列表
    name_by_slug = {e['slug']: e['name'] for e in native_entries}
    for sid, info in v2_map.items():
        name_by_slug[sid] = info['name']

    native_species_defs: list[dict[str, Any]] = []
    for e in native_entries:
        slug = e['slug']
        bs = computed_stats[slug]
        rr = computed_radar.get(slug) or stats_to_radar(bs)
        evo_info = EVO_LINKS.get(slug)
        evo_to = evo_info[0] if evo_info else None
        evo_lv = evo_info[1] if evo_info else None
        is_final = evo_to is None
        prev_slug = prev_of.get(slug)
        evolves_from_name = name_by_slug[prev_slug] if prev_slug else e['evolvesFromRaw']
        evolves_to_name = name_by_slug[evo_to] if evo_to else None
        arch = SLUG_ARCHETYPE.get(slug, 'balanced')

        learnset = build_learnset(
            slug=slug,
            types=e['types'],
            bs=bs,
            is_final=is_final,
            is_legend_or_mega=(e['isLegendary'] or e['isMega']),
            valid_skills=valid_skills,
        )
        bio, obtain = make_bio_and_obtain(
            slug=slug,
            name=e['name'],
            types=e['types'],
            star_label=e['starTier']['label'],
            note=e['note'],
            evolves_from_name=evolves_from_name,
            evolves_to_name=evolves_to_name,
            evolve_lv=evo_lv,
            is_mega=e['isMega'],
            is_legend=e['isLegendary'],
            archetype=arch,
        )
        weight_kg, height_m = estimate_weight_height(
            e['dexId'], is_final, e['isMega'], e['isLegendary'], e['types']
        )
        catch_rate, exp_yield = estimate_catch_and_exp(
            e['starTier']['metal'], e['starTier']['stars'], is_final, e['isLegendary'], e['isMega']
        )

        rec: dict[str, Any] = {
            'id': slug,
            'spriteKey': slug,
            'dexId': e['dexId'],
            'name': e['name'],
            'types': e['types'],
            'starTier': e['starTier'],
            'radarRatios': rr,
            'baseStats': bs,
            'baseStageId': find_base_stage(slug),
            'learnset': learnset,
            'catchRate': catch_rate,
            'expYield': exp_yield,
            'weightKg': weight_kg,
            'heightM': height_m,
            'bio': bio,
            'obtainTip': obtain,
            'recommendedNature': pick_recommended_nature(bs),
            'hasShinyAsset': e['hasShinyAsset'],
        }
        if evo_to:
            rec['evolvesTo'] = evo_to
            rec['evolveLevel'] = evo_lv
        if e['isMega']:
            rec['isMega'] = True
        if e['isLegendary']:
            rec['isLegendary'] = True
        if e['hasShinyAsset']:
            rec['shinyNote'] = '五品原版独立异色稀有形态'
        else:
            rec['shinyTintFilter'] = TYPE_SHINY_FILTER[e['types'][0]]
        native_species_defs.append(rec)

    # 校验所有进化链六维严格正向增长
    all_stats_lookup = {s['id']: s['baseStats'] for s in native_species_defs}
    for sid, info in v2_map.items():
        all_stats_lookup[sid] = info['baseStats']
    for src, (dst, _lv) in EVO_LINKS.items():
        sb, db = all_stats_lookup[src], all_stats_lookup[dst]
        for k in ('hp', 'atk', 'def', 'spatk', 'spdef', 'spd'):
            assert db[k] > sb[k], f'Stat did not grow on evo {src}->{dst} ({k}: {sb[k]} -> {db[k]})'

    # 5) 写入 2 张 V2 缺失的独立异色 PNG（yadi_shiny.png, yaqi_shiny.png）—— 绝不触碰 yadi.png / yaqi.png
    bonus_shiny_results: list[dict[str, Any]] = []
    for item in BONUS_V2_SHINY:
        out_fn = item['outFile']
        assert out_fn not in protected_v2_files, f'Refusing to overwrite protected V2 file: {out_fn}'
        _, _, out_s, az_s = normalize_pair(
            RGBA_SRC_DIR / item['normalSource'],
            RGBA_SRC_DIR / item['shinySource'],
        )
        assert out_s is not None
        out_s.save(SPRITE_OUT_DIR / out_fn, format='PNG', optimize=True)
        bonus_shiny_results.append({
            'speciesId': item['speciesId'],
            'dexId': item['dexId'],
            'name': item['name'],
            'shinyPath': f'./assets/sprites/{out_fn}',
            'sourceFile': item['shinySource'],
            'alphaZeroPct': az_s,
        })

    # 6) 提取白底发光双将（诸葛亮 & 司马懿）
    zgl_raw, smy_raw = extract_zhuge_and_sima(EGO_RIVAL_IMG)
    zgl_img, zgl_az = normalize_sprite_rgba(zgl_raw, preserve_soft_glow=True)
    smy_img, smy_az = normalize_sprite_rgba(smy_raw, preserve_soft_glow=True)
    assert 'zhugeliang.png' not in protected_v2_files and 'simayi.png' not in protected_v2_files
    zgl_img.save(SPRITE_OUT_DIR / 'zhugeliang.png', format='PNG', optimize=True)
    smy_img.save(SPRITE_OUT_DIR / 'simayi.png', format='PNG', optimize=True)

    zgl_bs = {'hp': 102, 'atk': 86, 'def': 94, 'spatk': 130, 'spdef': 114, 'spd': 114}  # BST = 640
    smy_bs = {'hp': 100, 'atk': 90, 'def': 92, 'spatk': 128, 'spdef': 110, 'spd': 120}  # BST = 640

    bonus_cutout_defs: list[dict[str, Any]] = [
        {
            'id': 'zhugeliang',
            'spriteKey': 'zhugeliang',
            'dexId': 522,  # 暂编后 488 序号（紧接 #521 周瑜）
            'name': '诸葛亮',
            'types': ['火'],
            'starTier': {'metal': 'gold', 'stars': 2, 'label': '黄金2星'},
            'radarRatios': stats_to_radar(zgl_bs),
            'baseStats': zgl_bs,
            'baseStageId': 'zhugeliang',
            'isLegendary': True,
            'learnset': build_learnset('zhugeliang', ['火'], zgl_bs, True, True, valid_skills),
            'catchRate': 20,
            'expYield': 284,
            'weightKg': 58.0,
            'heightM': 1.8,
            'bio': CUSTOM_BIOS['zhugeliang'],
            'obtainTip': CUSTOM_OBTAIN['zhugeliang'],
            'recommendedNature': '谨慎',
            'hasShinyAsset': False,
            'shinyTintFilter': 'hue-rotate(196deg) saturate(1.32) brightness(1.06)',
            'shinyNote': '幽蓝星火羽翼稀有配色',
        },
        {
            'id': 'simayi',
            'spriteKey': 'simayi',
            'dexId': 523,  # 暂编后 488 序号（紧接 #522 诸葛亮）
            'name': '司马懿',
            'types': ['恶', '超'],
            'starTier': {'metal': 'gold', 'stars': 2, 'label': '黄金2星'},
            'radarRatios': stats_to_radar(smy_bs),
            'baseStats': smy_bs,
            'baseStageId': 'simayi',
            'isLegendary': True,
            'learnset': build_learnset('simayi', ['恶', '超'], smy_bs, True, True, valid_skills),
            'catchRate': 20,
            'expYield': 284,
            'weightKg': 60.0,
            'heightM': 1.8,
            'bio': CUSTOM_BIOS['simayi'],
            'obtainTip': CUSTOM_OBTAIN['simayi'],
            'recommendedNature': '谨慎',
            'hasShinyAsset': False,
            'shinyTintFilter': 'hue-rotate(-118deg) saturate(1.28) brightness(1.08)',
            'shinyNote': '绯金魅影双翼稀有配色',
        },
    ]

    # 再次检查 bonus_cutout 文案零禁词
    for rec in bonus_cutout_defs:
        for fld in ('bio', 'obtainTip', 'shinyNote'):
            txt = rec.get(fld, '')
            assert '**' not in txt and '`' not in txt
            assert not FORBIDDEN_META_RE.search(txt), f'Forbidden meta in {rec["id"]}.{fld}'

    all_new = native_species_defs + bonus_cutout_defs

    # 7) 构建 V3_DEX_PLAYABLE_MAP（93 原生 RGBA + 14 既有 V2 奖励宠补链 + 2 后488宿敌神将）
    canonical_v2_bonus_14 = sorted(
        (int(x['dexNo']), str(x['v2Id']), str(x['name']))
        for x in p462['summary'].get('v2BonusSpeciesMissingFullDexArchiveLink', [])
    )
    # 合并动态检测到的任何漏链（保持完全幂等，即使 fullDexArchive.ts 已被并发同步）
    v2_bonus_links_map: dict[int, tuple[str, str]] = {d: (sid, nm) for d, sid, nm in canonical_v2_bonus_14}
    for d, sid, nm in v2_missing_fda:
        v2_bonus_links_map.setdefault(d, (sid, nm))
    v2_bonus_links = sorted((d, sid, nm) for d, (sid, nm) in v2_bonus_links_map.items())

    dex_playable_map: dict[int, str] = {}
    for d, sid, _nm in v2_bonus_links:
        dex_playable_map[d] = sid
    for s in all_new:
        dex_playable_map[s['dexId']] = s['id']

    # 8) 构建 V3_ROUTE_ENCOUNTER_POOLS
    route_pools = build_route_encounter_pools(all_new)

    # 9) 生成 src/data/spritesV3Imported.ts
    native_shiny_count = sum(1 for s in native_species_defs if s['hasShinyAsset'])
    ts_parts: list[str] = [
        '/**',
        ' * 《少年精灵王》V3 批量导入精灵档案（由 scripts/import_rgba_v3.py 自动生成）',
        ' *',
        f' * - 原生官方透明 RGBA 新物种：{len(native_species_defs)} 只（含 {native_shiny_count} 对独立五品异色立绘）',
        ' *   · 跳过 #323 小发条（与既有 V2 xiaofatiao_alt 及异色像素完全一致，均值差 2.47/255）',
        ' *   · 拆出 #250 小毒蝎初阶原图 (p1) 与 #251 机械五毒蝎二阶原图 (thumb)',
        f' * - 宿敌白底柔光去底新物种：{len(bonus_cutout_defs)} 只（#522 诸葛亮 / #523 司马懿，后 488 暂编序号）',
        f' * - 既有 V2 补齐独立异色补丁：{len(bonus_shiny_results)} 张（yadi_shiny.png / yaqi_shiny.png）',
        f' * - 接入后总可玩精灵形态：{len(v2_map)} (V2) + {len(all_new)} (V3) = {len(v2_map) + len(all_new)} 只',
        ' * - 所有 spriteKey 严格对应 ./assets/sprites/<key>.png（440×440 底部居中透明 RGBA）',
        ' */',
        '',
        "import type { SpeciesDef } from './types.ts';",
        '',
        '/** 93 只官方原生透明 RGBA 精灵物种（#067 ~ #370，含 #338 小小芽 & #339 美草鹿） */',
        'export const V3_NATIVE_RGBA_SPECIES: readonly SpeciesDef[] = [',
        *[format_species_ts(s) for s in native_species_defs],
        '];',
        '',
        '/** 2 只视觉核验通过的白底外发光去底宿敌神将（诸葛亮 / 司马懿） */',
        'export const V3_BONUS_CUTOUT_SPECIES: readonly SpeciesDef[] = [',
        *[format_species_ts(s) for s in bonus_cutout_defs],
        '];',
        '',
        '/** V3 全量新增精灵物种（93 原生 RGBA + 2 宿敌神将 = 95 只） */',
        'export const V3_IMPORTED_SPECIES: readonly SpeciesDef[] = [',
        '  ...V3_NATIVE_RGBA_SPECIES,',
        '  ...V3_BONUS_CUTOUT_SPECIES,',
        '];',
        '',
        '/** 图鉴编号 → 可玩 speciesId 增量映射（覆盖 93 原生新宠 + 14 既有 V2 补链 + 2 后488神将；同步修正 #367 国王乔巴指向 guowangqiaoba） */',
        'export const V3_DEX_PLAYABLE_MAP: Record<number, string> = {',
    ]
    for d in sorted(dex_playable_map.keys()):
        sid = dex_playable_map[d]
        tag = ' // V2 补链' if d in v2_bonus_links_map else (' // 修正指向真身' if d == 367 else '')
        ts_parts.append(f"  {d}: {ts_str(sid)},{tag}")
    ts_parts.extend([
        '};',
        '',
        '/** 既有 V2 精灵缺失的独立五品异色 PNG 补丁（文件已生成至 public/assets/sprites/，未改动原普通图） */',
        'export interface BonusShinyPatchEntry {',
        '  dexId: number;',
        '  name: string;',
        '  shinyPath: string;',
        '  sourceFile: string;',
        '}',
        '',
        'export const V3_BONUS_SHINY_PATCH: Record<string, BonusShinyPatchEntry> = {',
    ])
    for b in bonus_shiny_results:
        ts_parts.append(
            f"  {b['speciesId']}: {{ dexId: {b['dexId']}, name: {ts_str(b['name'])}, "
            f"shinyPath: {ts_str(b['shinyPath'])}, sourceFile: {ts_str(b['sourceFile'])} }},"
        )
    ts_parts.extend([
        '};',
        '',
        '/** 既有 V2 精灵可衔接的新超进化目标提示（供主线接入时选用） */',
        'export const V3_V2_MEGA_LINK_PATCH: Record<string, { dexId: number; name: string; megaTo: string; megaDexId: number; megaName: string }> = {',
        "  cilijuxie: { dexId: 32, name: '磁力巨蟹', megaTo: 'ciligange', megaDexId: 261, megaName: '磁力钢颚' },",
        '};',
        '',
        '/** 推荐野外明雷与庄园召唤阵分档精灵池（全部 ID 均属于 V3_IMPORTED_SPECIES） */',
        'export const V3_ROUTE_ENCOUNTER_POOLS: Record<string, string[]> = {',
    ])
    for pool_name, ids in route_pools.items():
        arr_ts = ', '.join(ts_str(i) for i in ids)
        ts_parts.append(f'  {pool_name}: [{arr_ts}],')
    ts_parts.extend([
        '};',
        '',
        '/** V3 资产导入统计摘要 */',
        'export const V3_IMPORT_STATS = {',
        f'  existingV2SpeciesCount: {len(v2_map)},',
        f'  nativeRgbaSpeciesImported: {len(native_species_defs)},',
        f'  bonusWhiteBgCutoutSpeciesImported: {len(bonus_cutout_defs)},',
        f'  totalSpeciesImported: {len(all_new)},',
        f'  totalPlayableAfterWiring: {len(v2_map) + len(all_new)},',
        f'  normalPngsCreated: {len(all_new)},',
        f'  nativeNormalPngsCreated: {len(native_species_defs)},',
        f'  cutoutNormalPngsCreated: {len(bonus_cutout_defs)},',
        f'  newSpeciesShinyPngsCreated: {native_shiny_count},',
        f'  bonusV2ShinyPngsCreated: {len(bonus_shiny_results)},',
        f'  totalShinyPngsCreated: {native_shiny_count + len(bonus_shiny_results)},',
        f'  totalPngFilesCreated: {len(all_new) + native_shiny_count + len(bonus_shiny_results)},',
        f'  v2MissingDexLinksPatched: {len(v2_bonus_links)},',
        f'  totalDexPlayableMapEntries: {len(dex_playable_map)},',
        '  skippedDuplicateDexIds: [323] as readonly number[],',
        '  rescuedSplitDexIds: [250] as readonly number[],',
        "  canvasSpec: '440x440 RGBA PNG, bottom-centered anchor, 6% padding, LANCZOS',",
        '} as const;',
        '',
    ])
    TS_OUT_PATH.write_text('\n'.join(ts_parts), encoding='utf-8')

    # 10) 生成 6×5 棋盘格 QA 验收图（前 3 格固定：#338 小小芽 / #339 美草鹿 / #339 美草鹿异色）
    az_map = {e['slug']: (e['alphaZeroPct'], e['shinyAlphaZeroPct']) for e in native_entries}
    az_map['zhugeliang'] = (zgl_az, None)
    az_map['simayi'] = (smy_az, None)
    sp_lookup = {s['id']: s for s in all_new}

    featured_specs: list[tuple[str, bool]] = [
        ('xiaoxiaoya', False),      # 1. #338 小小芽（普通）
        ('meicaolu', False),        # 2. #339 美草鹿（普通）
        ('meicaolu', True),         # 3. #339 美草鹿（五品异色）
        ('xiaoxiaoya', True),       # 4. #338 小小芽（五品异色）
        ('xiakuku', False),         # 5. #099 夏库库
        ('kawadi', False),          # 6. #247 卡瓦迪
        ('xiongmaodaxia', False),   # 7. #249 熊猫大侠
        ('xiaoduxie', False),       # 8. #250 小毒蝎（拆出初阶）
        ('jixiewuduxie', False),    # 9. #251 机械五毒蝎
        ('fukongyi', False),        # 10. #253 浮空翼
        ('caihongma', False),       # 11. #256 彩虹马
        ('jiaojiaobai', False),     # 12. #258 角角白
        ('moyanlong', False),       # 13. #260 魔焰龙
        ('ciligange', False),       # 14. #261 磁力钢颚
        ('gangchilongyu', False),   # 15. #266 钢齿龙鱼
        ('guailangzhu', False),     # 16. #279 怪狼蛛
        ('dusuhaibao', False),      # 17. #282 毒素海豹
        ('lianpaoyu', True),        # 18. #285 链炮鱼（异色）
        ('cuiyida', False),         # 19. #297 翠伊达
        ('mogudashi', False),       # 20. #305 蘑菇大师
        ('huanxiongjieke', False),  # 21. #321 浣熊杰克
        ('jiqiaodouxiong', False),  # 22. #322 机巧斗熊
        ('duyuer', True),           # 23. #335 毒玉儿（异色）
        ('timo', False),            # 24. #348 提莫
        ('keruika', False),         # 25. #350 克瑞卡
        ('lvyanjuxi', False),       # 26. #359 绿岩巨蜥
        ('caolongshou', False),     # 27. #364 糙龙兽
        ('guowangqiaoba', False),   # 28. #367 国王乔巴
        ('zhugeliang', False),      # 29. #522 诸葛亮（白底去底）
        ('simayi', False),          # 30. #523 司马懿（白底去底）
    ]
    tiles: list[tuple[str, str, Path]] = []
    for sid, is_sh in featured_specs:
        s = sp_lookup[sid]
        fn = f'{sid}_shiny.png' if is_sh else f'{sid}.png'
        az = az_map[sid][1] if is_sh else az_map[sid][0]
        sh_tag = ' ★异色' if is_sh else ''
        title = f"#{s['dexId']:03d} {s['name']}{sh_tag}"
        sub = f"{'/'.join(s['types'])} · {s['starTier']['label']} · α0={az:.1f}%"
        tiles.append((title, sub, SPRITE_OUT_DIR / fn))

    render_contact_sheet(tiles, SHEET_OUT_PATH, cols=6, rows=5)

    # 打印统计摘要
    min_az = min(
        [e['alphaZeroPct'] for e in native_entries]
        + [e['shinyAlphaZeroPct'] for e in native_entries if e['shinyAlphaZeroPct'] is not None]
        + [zgl_az, smy_az]
    )
    print('=== V3 RGBA Import Complete ===')
    print(f'Existing V2 species        : {len(v2_map)}')
    print(f'Native RGBA species added  : {len(native_species_defs)} (50 shiny pairs; skipped #323 dup; rescued #250)')
    print(f'Bonus white-BG cutouts     : {len(bonus_cutout_defs)} (zhugeliang α0={zgl_az}%, simayi α0={smy_az}%)')
    print(f'Total V3 species imported  : {len(all_new)}')
    print(f'Total playable after wire  : {len(v2_map) + len(all_new)}')
    print(f'New normal PNGs written    : {len(all_new)} ({len(native_species_defs)} native + {len(bonus_cutout_defs)} cutout)')
    print(f'New shiny PNGs written     : {native_shiny_count} (new) + {len(bonus_shiny_results)} (bonus V2: yadi, yaqi) = {native_shiny_count + len(bonus_shiny_results)}')
    print(f'Total PNGs written         : {len(all_new) + native_shiny_count + len(bonus_shiny_results)}')
    print(f'Min alpha_zero_pct         : {min_az:.1f}%')
    print(f'V2 bonus dex links included: {len(v2_bonus_links)} (live missing in fullDexArchive.ts: {len(v2_missing_fda)})')
    print(f'V3_DEX_PLAYABLE_MAP size   : {len(dex_playable_map)}')
    print(f'TS module written          : {TS_OUT_PATH.relative_to(ROOT)}')
    print(f'QA sheet written           : {SHEET_OUT_PATH.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
