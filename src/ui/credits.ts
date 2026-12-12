// Credits: the texture and data sources (CC BY 4.0, CC BY-SA 4.0, public domain), shown in-game.
// Reads the two CREDITS.md files served beside the data, so the credits live in one place.

const CSS = `
#credits { position: fixed; inset: 6vh 50% auto auto; transform: translateX(50%); width: min(760px, 92vw);
  max-height: 84vh; overflow: auto; z-index: 60; background: rgba(8, 14, 16, 0.96); border: 1px solid #2c4a44;
  color: #cfe3dc; font: 12px/1.5 ui-monospace, Menlo, monospace; padding: 14px 18px; }
#credits h1 { font-size: 14px; color: #ffd27a; margin: 14px 0 6px; letter-spacing: 0.08em; text-transform: uppercase; }
#credits h2, #credits h3 { font-size: 12px; color: #9fd8c8; margin: 10px 0 4px; }
#credits p, #credits li { margin: 3px 0; }
#credits ul { margin: 2px 0 6px 18px; padding: 0; }
#credits a { color: #7fc4ff; }
#credits code { color: #e8c98c; }
#credits .top { display: flex; justify-content: space-between; align-items: center; }
#credits .top b { color: #ffd27a; letter-spacing: 0.1em; }
#credits button { background: #0f201d; border: 1px solid #2c4a44; color: #cfe3dc; font: inherit; padding: 3px 10px; cursor: pointer; }
`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A small Markdown subset: headings, lists, paragraphs, links, <links>, **bold**, `code`. */
export function mdToHtml(md: string): string {
  const inline = (t: string) =>
    esc(t)
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/&lt;(https?:[^&\s]+)&gt;/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  const out: string[] = [];
  let para: string[] = [];
  let list: string[] | null = null;
  const flushPara = () => { if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<ul>${list.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>`); list = null; };
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (h) { flushPara(); flushList(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); }
    else if (li) { flushPara(); (list ??= []).push(li[1]); }
    else if (!line.trim()) { flushPara(); flushList(); }
    else if (list && /^\s+/.test(raw)) list[list.length - 1] += ' ' + line.trim();
    else { flushList(); para.push(line.trim()); }
  }
  flushPara(); flushList();
  return out.join('\n');
}

export function createCredits(): { toggle(): void; close(): void; isOpen(): boolean } {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const el = document.createElement('div');
  el.id = 'credits';
  el.style.display = 'none';
  document.body.append(el);
  let loaded = false;

  const base = import.meta.env.BASE_URL;
  async function load() {
    const parts = await Promise.all(['textures/CREDITS.md', 'data/CREDITS.md'].map(async (p) => {
      try { const r = await fetch(base + p); return r.ok ? await r.text() : ''; } catch { return ''; }
    }));
    el.innerHTML = `<div class="top"><b>CREDITS</b><button data-close>Close</button></div>
      <p>Planet maps, star data and ring profiles used by this game, with their sources and licences.</p>
      ${parts.map(mdToHtml).join('\n')}`;
    loaded = true;
  }
  el.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-close]')) api.close(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && api.isOpen()) { api.close(); e.stopPropagation(); } }, true);

  const btn = document.createElement('button');
  btn.textContent = 'Credits';
  btn.title = 'Sources and licences of the maps and data';
  btn.addEventListener('click', () => { btn.blur(); api.toggle(); });
  const place = () => {
    const bar = document.getElementById('savebar');
    if (bar && !btn.isConnected) bar.append(btn);
    else if (!btn.isConnected) requestAnimationFrame(place);
  };
  place();

  const api = {
    toggle() { if (api.isOpen()) api.close(); else { el.style.display = 'block'; if (!loaded) void load(); } },
    close() { el.style.display = 'none'; },
    isOpen() { return el.style.display !== 'none'; },
  };
  return api;
}
