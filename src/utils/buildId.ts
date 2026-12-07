/** 这个页面加载的前端版本：入口脚本的文件名（带内容哈希），换了构建就会变 */
export function readClientBuildId(): string | null {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]');
  return el ? (/(index-[A-Za-z0-9_-]+\.js)/.exec(el.src)?.[1] ?? null) : null;
}
