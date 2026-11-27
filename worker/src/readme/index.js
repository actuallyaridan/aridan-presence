// GET /readme/<card>.svg?theme=dark|light
//
//   music    what is playing, or the last song
//   github   stars, contributions, streaks and languages
//
// Both are drawn to sit in a GitHub README as if GitHub had made them, and
// both take their accent from the cover the music card is showing, the same
// way aridan.net does, so the README changes colour with the song.
//
// GitHub puts README images behind its camo proxy, which honours
// Cache-Control. no-cache makes it come back here on every view rather than
// keeping the first song it saw.
//
// The github card needs a GITHUB_TOKEN secret (a fine-grained token with no
// permissions is enough - GitHub's GraphQL API wants a token even for public
// data). Without one the card says so instead of failing.

import { accentFor, decodePng, dominant, DEFAULT_ACCENT } from "./accent.js";
import { renderMusic, renderGitHub, themeOf } from "./render.js";

export const LOGIN = "actuallyaridan";

const LISTENING = 2;

const GITHUB_TTL_MS = 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 1024 * 1024;

// Covers come from the agent, which is trusted, but the card fetches them
// from here, so only the CDNs they really live on are allowed.
const ART_HOSTS = [/\.mzstatic\.com$/, /^cdn\.discordapp\.com$/, /^media\.discordapp\.net$/, /^i\.scdn\.co$/];

const APPLE_SIZE_IN_PATH = /\/(\d+)x\1(bb|sr)(-\d+)?\.(jpg|png|webp)(\?.*)?$/i;

const CARD_PATH = /^\/readme\/(music|github)\.svg$/;

export function isReadmePath(pathname) {
  return CARD_PATH.test(pathname);
}

export async function handleReadme(request, env, presence) {
  if (request.method !== "GET") return new Response(null, { status: 405 });

  const url = new URL(request.url);
  const card = url.pathname.match(CARD_PATH)[1];
  const theme = themeOf(url.searchParams.get("theme"));

  const snapshot = await presence.snapshot();
  const svg = await buildCard(card, theme, snapshot, env, Date.now());

  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "no-cache, no-store, must-revalidate, max-age=0",
      "expires": "0",
      // The SVG is only ever an image, so nothing in it may run or load.
      "content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
    },
  });
}

// Split from the handler so it can be run without a Worker around it.
export async function buildCard(card, theme, snapshot, env, now) {
  const shown = shownTrack(snapshot);
  const accent = await accentOf(shown);

  if (card === "music") {
    let track = null;
    if (shown) {
      const art = artUrls(shown.activity);
      track = {
        title: shown.activity.details || "",
        artist: shown.activity.state || "",
        album: shown.activity.assets?.large_text || "",
        playing: shown.playing,
        start: shown.activity.timestamps?.start,
        end: shown.activity.timestamps?.end,
        at: shown.at,
        art: art ? await image(art.display) : null,
      };
    }
    return renderMusic({ theme, accent, track, now });
  }

  const stats = await gitHubStats(env);
  return renderGitHub({ theme, accent, stats, login: LOGIN });
}

/* ---------- The song ---------- */

// The site's shownTrack(): the song playing, or the last one while nothing is.
export function shownTrack(snapshot) {
  const playing = (snapshot?.activities || []).find((a) => a.type === LISTENING);
  if (playing) return { activity: playing, playing: true, at: snapshot.updated_at };

  const last = snapshot?.last_played;
  if (last?.activity && last.at) return { activity: last.activity, playing: false, at: last.at };

  return null;
}

// The cover as a plain https address, sized for showing and for sampling.
// Mirrors artwork() in the site's presenceClient.js.
export function artUrls(activity) {
  let image = activity?.assets?.large_image || "";

  if (image.startsWith("mp:external/")) {
    const tail = image.split(/\/https?\//)[1];
    image = tail ? "https://" + tail : "";
  }

  if (!image.startsWith("https://")) return null;

  let host;
  try {
    host = new URL(image).hostname;
  } catch {
    return null;
  }
  if (!ART_HOSTS.some((pattern) => pattern.test(host))) return null;

  if (host.endsWith("mzstatic.com") && APPLE_SIZE_IN_PATH.test(image)) {
    return {
      display: image.replace(APPLE_SIZE_IN_PATH, "/160x160$2$3.jpg$5"),
      sample: image.replace(APPLE_SIZE_IN_PATH, "/64x64$2$3.png$5"),
    };
  }

  return { display: image, sample: image };
}

/* ---------- Accent ---------- */

const accentCache = new Map();

export async function accentOf(shown) {
  const art = shown ? artUrls(shown.activity) : null;
  if (!art) return DEFAULT_ACCENT;

  if (accentCache.has(art.sample)) return accentCache.get(art.sample);

  let result = DEFAULT_ACCENT;
  try {
    const bytes = await fetchBytes(art.sample);
    const png = bytes && await decodePng(bytes);
    const colour = png && dominant(png.pixels);
    if (colour) result = { light: accentFor(colour, false), dark: accentFor(colour, true) };
  } catch {
    // A cover that will not load or decode leaves the cards grey, as the
    // site does.
  }

  if (accentCache.size > 50) accentCache.clear();
  accentCache.set(art.sample, result);
  return result;
}

/* ---------- Pictures ---------- */

async function image(url) {
  try {
    const response = await fetch(url, { cf: { cacheTtl: 86400, cacheEverything: true } });
    if (!response.ok) return null;

    const type = (response.headers.get("content-type") || "image/jpeg").split(";")[0];
    if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;

    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MAX_IMAGE_BYTES) return null;

    return `data:${type};base64,${base64(bytes)}`;
  } catch {
    return null;
  }
}

async function fetchBytes(url) {
  const response = await fetch(url, { cf: { cacheTtl: 86400, cacheEverything: true } });
  if (!response.ok) return null;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_IMAGE_BYTES) return null;
  return bytes;
}

function base64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/* ---------- GitHub ---------- */

const QUERY = `query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    # Forks count for stars, but not for languages, or a big fork of someone
    # else's code would fill the bar.
    owned: repositories(ownerAffiliations: OWNER, privacy: PUBLIC, first: 100) {
      totalCount
      nodes { stargazerCount }
    }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100) {
      nodes {
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name } }
        }
      }
    }
    contributionsCollection {
      totalPullRequestContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { contributionCount } }
      }
    }
  }
}`;

let gitHubCache = null;

async function gitHubStats(env) {
  if (gitHubCache && gitHubCache.until > Date.now()) return gitHubCache.value;
  if (!env?.GITHUB_TOKEN) return gitHubCache?.value || null;

  try {
    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        "authorization": "Bearer " + env.GITHUB_TOKEN,
        "content-type": "application/json",
        "user-agent": "aridan-presence/1.0 (+https://github.com/actuallyaridan/aridan-presence)",
      },
      body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
    });
    if (!response.ok) throw new Error("GitHub said " + response.status);

    const body = await response.json();
    const user = body?.data?.user;
    if (!user) throw new Error("No user in GitHub's answer");

    const value = summarise(user);
    gitHubCache = { value, until: Date.now() + GITHUB_TTL_MS };
    return value;
  } catch {
    // Old numbers beat no numbers. Try again in five minutes.
    if (gitHubCache) {
      gitHubCache.until = Date.now() + 5 * 60 * 1000;
      return gitHubCache.value;
    }
    return null;
  }
}

export function summarise(user) {
  const bytes = new Map();
  for (const repo of user.repositories.nodes) {
    for (const edge of repo.languages.edges) {
      bytes.set(edge.node.name, (bytes.get(edge.node.name) || 0) + edge.size);
    }
  }
  const total = [...bytes.values()].reduce((a, b) => a + b, 0) || 1;
  const languages = [...bytes.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, size]) => ({ name, share: size / total }));

  const calendar = user.contributionsCollection.contributionCalendar;
  const days = calendar.weeks.flatMap((week) => week.contributionDays.map((d) => d.contributionCount));

  return {
    stars: user.owned.nodes.reduce((sum, repo) => sum + repo.stargazerCount, 0),
    repos: user.owned.totalCount,
    followers: user.followers.totalCount,
    contributions: calendar.totalContributions,
    pullRequests: user.contributionsCollection.totalPullRequestContributions,
    ...streaks(days),
    languages,
  };
}

// Days in a row with at least one contribution. Today only breaks the
// current streak once it is over, so a morning with nothing yet still shows
// yesterday's run.
export function streaks(days) {
  let longest = 0;
  let run = 0;
  for (const count of days) {
    run = count > 0 ? run + 1 : 0;
    if (run > longest) longest = run;
  }

  let current = 0;
  let i = days.length - 1;
  if (i >= 0 && days[i] === 0) i--;
  while (i >= 0 && days[i] > 0) {
    current++;
    i--;
  }

  return { currentStreak: current, longestStreak: longest };
}
