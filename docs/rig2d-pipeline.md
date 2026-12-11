# V2 Rig2D 60fps 骨骼与物理动画管线（Nano Banana 3 原生透明拆件 SOP）

> **一句话原则**：不再让生图模型画容易抖动、帧数受限的逐帧序列图，也不跑重型视频生成；用 **Nano Banana 3 原生真透明 RGBA PNG + 全画布坐标锁定** 把一张标准立绘拆成像素对齐的独立部件，在 PixiJS v8 中用 **统一前向运动学（FK）+ 耦合弹簧摆物理（Physics3）+ `MeshPlane` 顶点波形变形** 实时 60fps 驱动。大世界、小屋、战斗舞台全部复用同一套资产与运行时。

## 1. 适用范围与现成资产

- **运行时引擎**：`src/v2/runtime/rig2d.ts`（`createRig2DInstance` / `prewarmRig2D`）
- **注册表入口**：`src/v2/runtime/scenePrewarmer.ts`（`HERO_RIG_MANIFESTS`、`SPECIES_RIG_MANIFESTS`）
- **离线打包与关节校验脚本**：`scripts/rig2d-pack.py`
- **已验证标杆范例**：
  - `public/assets/v2/rigs/hero_boy/`（6 部件：`head`, `torso`, `arm_front`, `arm_back`, `leg_front`, `leg_back`）
  - `public/assets/v2/rigs/huobaotu/`（11 部件：含 `chest_ruff` 胸毛遮挡层、双耳弹簧摆、`tail_flame` & `mane_flame` 实时 `MeshPlane` 火焰波形）

## 2. 四步标准制作流程

### 第 1 步：准备标准 512×512 朝右透明母版

1. 选取清晰、无裁切的正面 3/4 立绘，统一水平整理为 **面向右侧（canonical right-facing）**。
2. 等比缩放至主体高度约 `430px`，居中放入 `512×512` 真透明画布，脚底稳落在 `y = 476`（四周各留 ≥ 36px 安全边距，防止摆动与火焰飘扬出界）。

### 第 2 步：Nano Banana 3 原生 RGBA 像素锁拆件

**关键铁律**：
- **绝不要求白底或纯色绿/洋红底**——只要提示词里写清「原生真透明 PNG（true alpha=0）」，Nano Banana 3 会直接输出 1024×1024 无损 8-bit RGBA PNG，边缘天生抗锯齿、零抠图残留，且与母版像素重合率可达 **99.8%–100%**。
- **不重叠的部件可两两合并同一次出图**（如「远端耳 + 尾部」「近端臂 + 远端腿」），大幅减少调用次数；**有遮挡关系的关节必须分开出图并要求向内补画 14–18px 圆形关节帽**（颈柱向上延伸 +16px、肩/髋向内圆弧延伸、耳根/尾根向内延伸），防止旋转露缝。

每次出图末尾**原样附带**以下两段锁定块：

```text
Output: a PNG with a completely transparent background and a true alpha channel.
Everything outside the requested part(s) must be fully transparent (alpha 0).
No checkerboard grid pattern, no solid white, black, grey or green background,
no drop shadow, no ground shadow, no frame or border.

Canvas lock: preserve 100% of the exact full-canvas 1:1 square framing of the reference image
(512x512, or exact 1:1 multiple), with the EXACT same pixel coordinates, scale and empty margins.
Do not crop, zoom, resize, rotate or recenter any part; every part must sit at the exact same
pixel coordinates where it sits in the reference so it stacks back onto the master without moving.
```

### 第 3 步：分层顺序、自动求锚点与 4 格 QA 打包

常用层序纪律（从后到前 `zIndex`）：
- **人形角色**：`arm_back (1)` → `leg_back (2)` → `leg_front (3)` → `torso含短裤/裙 (4)` → `arm_front (5)` → `head (6)`。
  - 若 `leg_back` 带了多余裤腿，用 `region` 裁到裤口上方约 20px 的裸腿段，让 `torso` 独占完整短裤，彻底消除摆腿双裤缝。
- **带火焰/长耳/披风精灵**：`tail_flame (0)` → `mane_flame (1)` → `arm_back (2)` → `leg_back (3)` → `torso_lower (4)` → `leg_front (5)` → `arm_front (6)` → `chest_ruff (7)` → `ear_back (8)` → `ear_front (9)` → `head (10)`。
  - `chest_ruff` 可直接用 `region` 从同一张 `torso` 原图切出上部胸毛层（零额外出图），让前臂上端藏在胸毛后、前爪又能盖在腿前；双耳排在 `head` 后隐藏耳根接缝。

准备一份 JSON 规格文件后运行打包脚本：

```bash
python3 scripts/rig2d-pack.py --spec /path/to/rig_spec.json
```

脚本会自动完成：
1. 校验每张源图确为真透明 RGBA PNG 且外部透明像素占比 > 50%；
2. 按区域切出 2× 视网膜裁剪图写入 `public/assets/v2/rigs/<id>/*.png`；
3. 按每个部件关节端像素质心自动解算 `pivot` 并写出 `rig.json`；
4. 生成 4 格对照图 `[母版 | 静态拼合 | 骨骼与锚点 | 大步奔跑模拟]`，**必须肉眼验收确认 0 露缝、0 错位后才接入前端**。

### 第 4 步：接入运行时与实机 60fps 验收

1. 在 `src/v2/runtime/scenePrewarmer.ts` 的 `HERO_RIG_MANIFESTS` 或 `SPECIES_RIG_MANIFESTS` 注册 `./assets/v2/rigs/<id>/rig.json`。
2. 舞台仅需每帧传入真实逻辑速度 `(vx, vy)`、`facingLeft`、`dt` 与 `reducedMotion`，`Rig2DInstance.update()` 自动驱动步态前倾、双腿交替摆动、双臂反相摆动、耳朵/尾巴弹簧摆惯性、平滑转身以及火焰 `MeshPlane` 实时 S 形波浪。
3. 跑完 `npm run verify:v2 && npm run typecheck && npm run build` 后，用无头 Chrome DPR=2 抓拍至少 4–6 帧「待机 → 向右跑 → 折返向左跑」定格条并测量实时 rAF FPS（目标 60 FPS，0 控制台报错）。
