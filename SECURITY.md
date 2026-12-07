# 安全政策（Security Policy）

## 报告安全漏洞

如果你发现了可能影响在线服或自托管实例的安全问题（例如鉴权绕过、存档越权读写、上传文件校验绕过、XSS、DoS、依赖高危漏洞等）：

- **请勿**直接在公开 Issue 中披露可复现的攻击细节。
- 请优先使用 GitHub 仓库的 **Security Advisories（Report a vulnerability）** 私密提交；如暂不可用，请先开一条不含利用细节的 Issue 联系维护者 [@Daily-AC](https://github.com/Daily-AC) 获取私密沟通方式。
- 请尽可能提供：受影响文件/接口、最小复现步骤、潜在影响与建议修复思路。

## 自托管安全基线
1. **管理接口 fail-closed**：`/api/admin/*` 在未配置 `SNJLW_ADMIN_TOKEN` 时默认返回 `403`；若需启用，请使用高熵随机令牌并仅通过环境变量注入。
2. **绝不把可执行 JS/CSS 放进弱鉴权对象存储**：`VITE_CDN_BASE` 仅用于只读静态媒体资源（图片/音视频）；避免任何第三方可覆盖前端脚本的风险。
3. **反馈图片上传校验**：服务端强制校验文件真实魔数（仅允许 PNG/JPEG/WebP）与单图体积上限，并在读取接口附加 `X-Content-Type-Options: nosniff`。
4. **不要提交密钥与私密配置**：本机运维参数统一放在 `.gitignore` 忽略的 `local/` 或环境变量中。
