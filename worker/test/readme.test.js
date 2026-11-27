import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { decodePng, dominant, accentFor } from "../src/readme/accent.js";
import { renderMusic, renderGitHub, esc, ago } from "../src/readme/render.js";
import { artUrls, shownTrack, summarise, streaks, isReadmePath } from "../src/readme/index.js";

// A width x height RGB PNG, every row using the given filter type, so the
// decoder's undoing of each filter is checked against known pixels.
function png(width, height, pixel, filter = 0) {
  const rows = [];
  let previous = Buffer.alloc(width * 3);
  for (let y = 0; y < height; y++) {
    const raw = Buffer.alloc(width * 3);
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), x * 3);

    const out = Buffer.alloc(width * 3);
    for (let i = 0; i < raw.length; i++) {
      const left = i >= 3 ? raw[i - 3] : 0;
      const up = previous[i];
      const upLeft = i >= 3 ? previous[i - 3] : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      if (filter === 2) predicted = up;
      if (filter === 3) predicted = (left + up) >> 1;
      if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      out[i] = (raw[i] - predicted) & 0xff;
    }
    rows.push(Buffer.from([filter]), out);
    previous = raw;
  }

  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const gradient = (x, y) => [x * 30, y * 40, (x * y * 7) & 0xff];

for (const filter of [0, 1, 2, 3, 4]) {
  test(`decodes PNG rows with filter ${filter}`, async () => {
    const decoded = await decodePng(png(5, 4, gradient, filter));
    assert.equal(decoded.width, 5);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 5; x++) {
        const o = (y * 5 + x) * 4;
        assert.deepEqual([...decoded.pixels.subarray(o, o + 4)], [...gradient(x, y), 255]);
      }
    }
  });
}

test("not a PNG is null, not a throw", async () => {
  assert.equal(await decodePng(new Uint8Array([1, 2, 3])), null);
});

test("a red cover gives a red accent, readable on both themes", async () => {
  const decoded = await decodePng(png(8, 8, () => [200, 30, 40]));
  const colour = dominant(decoded.pixels);
  assert.ok(colour.h > 350 || colour.h < 10, `hue ${colour.h}`);
  const dark = accentFor(colour, true);
  const light = accentFor(colour, false);
  assert.ok(dark.l > light.l, "dark theme gets the lighter shade");
});

test("Apple covers are resized; other hosts are refused", () => {
  const apple = artUrls({ assets: { large_image: "https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/600x600bb.png" } });
  assert.equal(apple.display, "https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/160x160bb.jpg");
  assert.equal(apple.sample, "https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/64x64bb.png");

  const viaDiscord = artUrls({ assets: { large_image: "mp:external/abc/https/is1-ssl.mzstatic.com/x/600x600bb.jpg" } });
  assert.equal(viaDiscord.sample, "https://is1-ssl.mzstatic.com/x/64x64bb.png");

  assert.equal(artUrls({ assets: { large_image: "https://evil.example/a.png" } }), null);
  assert.equal(artUrls({ assets: { large_image: "http://is1-ssl.mzstatic.com/a.png" } }), null);
});

test("the card shows what is playing, else the last song", () => {
  const song = { type: 2, details: "A" };
  assert.equal(shownTrack({ activities: [{ type: 0 }, song], updated_at: 5 }).playing, true);
  const last = shownTrack({ activities: [], last_played: { activity: song, at: 9 } });
  assert.deepEqual(last, { activity: song, playing: false, at: 9 });
  assert.equal(shownTrack({ activities: [] }), null);
});

test("song titles cannot break out of the SVG", () => {
  const accent = { dark: { color: "#666", text: "#999", h: 0, s: 0, l: 40 }, light: { color: "#666", text: "#555", h: 0, s: 0, l: 40 } };
  const svg = renderMusic({
    theme: "dark", accent, assets: {}, now: 10,
    track: { title: "</div><script>x</script> & co", artist: "\"A\"", playing: false, at: 0 },
  });
  assert.ok(!svg.includes("<script>"));
  assert.ok(svg.includes("&lt;/div&gt;&lt;script&gt;x&lt;/script&gt; &amp; co"));
  assert.equal(esc("'"), "&#39;");
});

test("how long ago, in words", () => {
  assert.equal(ago(10_000), "just now");
  assert.equal(ago(5 * 60_000), "5 minutes ago");
  assert.equal(ago(60 * 60_000), "an hour ago");
  assert.equal(ago(30 * 60 * 60_000), "yesterday");
  assert.equal(ago(72 * 60 * 60_000), "3 days ago");
});

test("GitHub's answer becomes the card's numbers", () => {
  const stats = summarise({
    followers: { totalCount: 3 },
    owned: { totalCount: 2, nodes: [{ stargazerCount: 10 }, { stargazerCount: 5 }] },
    repositories: { nodes: [
      { languages: { edges: [{ size: 300, node: { name: "C++" } }, { size: 100, node: { name: "CSS" } }] } },
      { languages: { edges: [{ size: 100, node: { name: "CSS" } }] } },
    ] },
    contributionsCollection: {
      totalPullRequestContributions: 4,
      contributionCalendar: { totalContributions: 7, weeks: [{ contributionDays: [{ contributionCount: 2 }] }] },
    },
  });
  assert.equal(stats.stars, 15);
  assert.equal(stats.repos, 2);
  assert.deepEqual(stats.languages.map((l) => [l.name, l.share]), [["C++", 0.6], ["CSS", 0.4]]);
  assert.equal(stats.currentStreak, 1);
});

test("streaks: today with nothing yet does not end the current one", () => {
  assert.deepEqual(streaks([1, 1, 0, 1, 1, 1, 0]), { currentStreak: 3, longestStreak: 3 });
  assert.deepEqual(streaks([1, 1, 1, 1, 0, 1, 2]), { currentStreak: 2, longestStreak: 4 });
  assert.deepEqual(streaks([0, 0, 0]), { currentStreak: 0, longestStreak: 0 });
  assert.deepEqual(streaks([]), { currentStreak: 0, longestStreak: 0 });
});

test("only the two cards have routes", () => {
  assert.ok(isReadmePath("/readme/github.svg"));
  assert.ok(isReadmePath("/readme/music.svg"));
  assert.ok(!isReadmePath("/readme/header.svg"));
  assert.ok(!isReadmePath("/readme/project/neofreebird.svg"));
});

test("the stats card counts the way GitHub does, and copes without stats", () => {
  const accent = { dark: { color: "#666", text: "#999", h: 0, s: 0, l: 40 }, light: { color: "#666", text: "#555", h: 0, s: 0, l: 40 } };
  const stats = {
    stars: 2051, contributions: 193, pullRequests: 1, currentStreak: 1, longestStreak: 7, followers: 145,
    languages: [{ name: "C++", share: 0.54 }, { name: "<b>", share: 0.46 }],
  };
  const svg = renderGitHub({ theme: "light", accent, stats, login: "x" });
  assert.ok(svg.includes(">2.1k<"));
  assert.ok(svg.includes("1<small>day</small>"));
  assert.ok(svg.includes("7<small>days</small>"));
  assert.ok(svg.includes("&lt;b&gt;") && !svg.includes("<b><b>"));
  assert.ok(renderGitHub({ theme: "dark", accent, stats: null, login: "x" }).includes("taking a break"));
});
