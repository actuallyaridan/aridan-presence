// The cards on github.com/actuallyaridan. They are drawn to look like part of
// GitHub - its colours, its system font, its Box and Label components - with
// one thing GitHub would never do: the accent comes from the album art.
//
// Each card is an SVG holding a <foreignObject> of plain HTML and CSS, so it
// is laid out the way GitHub's own pages are rather than placed by hand.
// GitHub shows them as <img>, which loads nothing from outside, so the cover
// arrives here already as a data: address. Nothing in this file fetches.

export const WIDTH = 840;

// Primer's tokens, as GitHub uses them in each theme.
const THEMES = {
  dark: {
    page: "#0d1117",
    muted: "#151b23",
    border: "#3d444d",
    text: "#f0f6fc",
    subtle: "#9198a1",
    track: "rgba(101, 108, 118, 0.2)",
    gap: "#0d1117",
  },
  light: {
    page: "#ffffff",
    muted: "#f6f8fa",
    border: "#d1d9e0",
    text: "#1f2328",
    subtle: "#59636e",
    track: "rgba(129, 139, 152, 0.12)",
    gap: "#ffffff",
  },
};

export function themeOf(name) {
  return name === "light" ? "light" : "dark";
}

/* ---------- Music ---------- */

// What is playing, or the last song and how long ago it stopped.
export function renderMusic({ theme, accent, track, now }) {
  const t = THEMES[theme];
  const a = accent[theme];
  const height = 98;

  if (!track) {
    const css = `
      .empty { height: 100%; display: flex; align-items: center; justify-content: center; color: ${t.subtle}; }
    `;
    return frame({ height, t, css, body: `<div class="box empty">Nothing playing right now</div>` });
  }

  let label = `<span class="label quiet">Last played</span><span class="when">${esc(ago(now - track.at))}</span>`;
  let progress = "";

  if (track.playing) {
    label = `<span class="label">Listening now</span>`;

    const { start, end } = track;
    if (start && end && end > start) {
      const done = clamp((now - start) / (end - start), 0, 1);
      const left = Math.max(0, (end - now) / 1000);
      // Starts where the song really is and fills to the end over the time
      // that is left, so it keeps moving for as long as the page is open.
      progress = `
        <div class="bar"><div class="fill"></div></div>
        <style>
          .fill { width: ${(done * 100).toFixed(2)}%; animation: play ${left.toFixed(1)}s linear forwards; }
          @keyframes play { to { width: 100%; } }
          @media (prefers-reduced-motion: reduce) { .fill { animation: none; } }
        </style>`;
    }
  }

  const css = `
    .box { display: flex; gap: 16px; align-items: center; padding: 16px; }
    .art { width: 64px; height: 64px; border-radius: 6px; flex: none; object-fit: cover; background: ${t.muted}; border: 1px solid ${t.border}; }
    .meta { min-width: 0; flex: 1; }
    .row { display: flex; align-items: center; gap: 8px; }
    .title { font-size: 16px; font-weight: 600; color: ${t.text}; }
    .artist { font-size: 14px; color: ${t.subtle}; margin-top: 2px; }
    .title, .artist { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .side { margin-left: auto; display: flex; align-items: center; gap: 8px; flex: none; }
    .label {
      display: inline-block;
      font-size: 12px; font-weight: 500; line-height: 18px; padding: 0 7px;
      border: 1px solid ${a.text}; border-radius: 2em; color: ${a.text};
    }
    .label.quiet { border-color: ${t.border}; color: ${t.subtle}; }
    .when { font-size: 12px; color: ${t.subtle}; }
    .bar { margin-top: 10px; height: 8px; border-radius: 6px; background: ${t.track}; overflow: hidden; }
    .fill { height: 100%; background: ${a.color}; }
  `;

  const art = track.art ? `<img class="art" src="${track.art}" alt=""/>` : `<div class="art"></div>`;

  const body = `
    <div class="box">
      ${art}
      <div class="meta">
        <div class="row">
          <div class="title">${esc(track.title)}</div>
          <div class="side">${label}</div>
        </div>
        <div class="artist">${esc(track.artist)}${track.album ? ` · ${esc(track.album)}` : ""}</div>
        ${progress}
      </div>
    </div>`;

  return frame({ height, t, css, body });
}

/* ---------- GitHub ---------- */

export function renderGitHub({ theme, accent, stats, login }) {
  const t = THEMES[theme];
  const a = accent[theme];

  if (!stats) {
    const css = `
      .empty { height: 100%; display: flex; align-items: center; justify-content: center; color: ${t.subtle}; }
    `;
    return frame({ height: 64, t, css, body: `<div class="box empty">GitHub stats are taking a break</div>` });
  }

  const days = (n) => `${fmt(n)}<small>${n === 1 ? "day" : "days"}</small>`;
  const figures = [
    ["Stars earned", fmt(stats.stars)],
    ["Contributions in the past year", fmt(stats.contributions)],
    ["Pull requests in the past year", fmt(stats.pullRequests)],
    ["Current streak", days(stats.currentStreak)],
    ["Longest streak in the past year", days(stats.longestStreak)],
    ["Followers", fmt(stats.followers)],
  ].map(([label, value]) => `<div class="figure"><div class="num">${value}</div><div class="what">${esc(label)}</div></div>`).join("");

  // Steps of the accent rather than GitHub's language colours, so the bar
  // reads as one colour with the rest of the page.
  const top = stats.languages.slice(0, 6);
  const shade = (i) => alpha(a, 1 - i * (0.7 / Math.max(1, top.length - 1)));
  const langs = top.map((l, i) => ({ ...l, colour: shade(i) }));
  // The rest go in one grey "Other", as GitHub's own bar does, so it fills.
  const rest = stats.languages.slice(6).reduce((sum, l) => sum + l.share, 0);
  if (rest >= 0.001) langs.push({ name: "Other", share: rest, colour: t.subtle });

  const segments = langs.map((l) =>
    `<span style="width:${(l.share * 100).toFixed(2)}%;background:${l.colour}"></span>`).join("");
  const legend = langs.map((l) =>
    `<li><i style="background:${l.colour}"></i><b>${esc(l.name)}</b> ${(l.share * 100).toFixed(1)}%</li>`).join("");

  const height = 236;
  const css = `
    .head {
      display: flex; justify-content: space-between; align-items: center;
      padding: 0 16px; height: 44px; background: ${t.muted}; border-bottom: 1px solid ${t.border};
      font-size: 14px; color: ${t.subtle};
    }
    .head b { color: ${t.text}; font-weight: 600; display: flex; align-items: center; gap: 8px; }
    .head svg { width: 16px; height: 16px; }
    .figures { display: grid; grid-template-columns: repeat(6, 1fr); padding: 16px 16px 14px; gap: 16px; }
    .num { font-size: 24px; font-weight: 600; color: ${t.text}; line-height: 30px; }
    .num small { font-size: 14px; font-weight: 400; color: ${t.subtle}; margin-left: 4px; }
    .what { font-size: 12px; line-height: 16px; color: ${t.subtle}; margin-top: 2px; }
    .langs { border-top: 1px solid ${t.border}; padding: 14px 16px 16px; }
    h2 { margin: 0 0 10px; font-size: 14px; font-weight: 600; color: ${t.text}; }
    .bar { display: flex; height: 8px; border-radius: 6px; overflow: hidden; background: ${t.track}; }
    .bar span { display: block; height: 100%; }
    .bar span + span { border-left: 2px solid ${t.gap}; }
    ul { list-style: none; padding: 0; margin: 10px 0 0; display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: ${t.subtle}; }
    li { display: flex; align-items: center; gap: 6px; }
    li i { width: 8px; height: 8px; border-radius: 50%; }
    li b { color: ${t.text}; font-weight: 600; }
  `;

  const body = `
    <div class="box">
      <div class="head"><b>${icon.graph(t.subtle)}GitHub stats</b><span>@${esc(login)}</span></div>
      <div class="figures">${figures}</div>
      <div class="langs">
        <h2>Languages</h2>
        <div class="bar">${segments}</div>
        <ul>${legend}</ul>
      </div>
    </div>`;

  return frame({ height, t, css, body });
}

/* ---------- Shared ---------- */

// GitHub's font stack: whatever the viewer's system uses, as GitHub does.
const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif`;

function frame({ height, t, css, body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">
<foreignObject x="0" y="0" width="${WIDTH}" height="${height}">
<div xmlns="http://www.w3.org/1999/xhtml" class="root">
<style>
  * { box-sizing: border-box; }
  .root { width: ${WIDTH}px; height: ${height}px; font-family: ${FONT}; font-size: 14px; line-height: 1.5; color: ${t.text}; }
  .box { width: 100%; height: 100%; background: ${t.page}; border: 1px solid ${t.border}; border-radius: 6px; overflow: hidden; }
  ${css}
</style>
${body}
</div>
</foreignObject>
</svg>`;
}

// Drawn here, in the spirit of GitHub's Octicons, so nothing is borrowed.
const SVG = 'xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"';
const icon = {
  graph: (c) => `<svg ${SVG}><path d="M1.75 1.5v12.75h12.75" fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 10.5 7.5 7l2.25 2.25L13.5 4.5" fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

function alpha(a, value) {
  return `hsla(${a.h}, ${a.s}%, ${a.l}%, ${value.toFixed(2)})`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// GitHub's way: 2051 is 2.1k, 596 stays 596.
function fmt(n) {
  n = Number(n || 0);
  if (n >= 1000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, "") + "k";
  return String(n);
}

export function ago(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "a minute ago" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

// Everything that reaches the markup from outside goes through this, song
// titles included: the SVG is XML, so a stray & alone would break the card.
export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
