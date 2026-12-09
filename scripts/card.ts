/**
 * Daily: build the neofetch-style profile card (ASCII portrait + info + GitHub stats).
 *
 * Usage: GITHUB_TOKEN=... bun scripts/card.ts
 * Locally: GITHUB_TOKEN=$(gh auth token) bun scripts/card.ts
 *
 * Reads profile-card/portrait.txt (made by scripts/portrait.ts) and writes
 * profile-card/card-{dark,light}.svg plus the contact icons, icon-<name>-{dark,light}.svg.
 */
import { ICONS, type Icon } from "./icons";

const LOGIN = "j3lte";
const PROMPT = "jelte@lagendijk";

/** Edit these to change what the card says. `null` adds an empty line. */
const ABOUT: ([string, string] | null)[] = [
  ["OS", "macOS, Linux"],
  ["Uptime", "{uptime}"],
  ["Host", "Rotterdam, The Netherlands"],
  ["Kernel", "Software Engineer"],
  ["Shell", "zsh"],
  ["IDE", "VS Code"],
  null,
  ["Languages.Programming", "TypeScript, JavaScript, Go"],
  ["Languages.Runtime", "Deno, Bun, Node.js"],
  ["Languages.Real", "Dutch, English"],
  null,
  ["Hobbies.Software", "Homelab, Docker, Reverse engineering"],
  ["Hobbies.Real", "Photography, Hardware tinkering"],
];

const CONTACT: [string, string][] = [
  ["Website", "j3lte.com"],
  ["LinkedIn", "jeltelagendijk"],
  ["Instagram", "@j3lte"],
  ["Threads / X", "@j3lte"],
];

// Layout, in px. Characters are 0.6em wide; every line is stretched to its exact
// character width, so columns line up whichever monospace font the viewer has.
const FONT_SIZE = 16;
const CHAR_W = FONT_SIZE * 0.6;
const LINE_H = 20;
const PAD = 24;
const GAP = 32;
const INFO_COLS = 58;

const THEMES = {
  dark: {
    bg: "#161b22",
    border: "#30363d",
    text: "#c9d1d9",
    key: "#ffa657",
    value: "#a5d6ff",
    dim: "#616e7f",
  },
  light: {
    bg: "#f6f8fa",
    border: "#d0d7de",
    text: "#24292f",
    key: "#953800",
    value: "#0a3069",
    dim: "#a0acb8",
  },
};

type Theme = (typeof THEMES)["dark"];
type Segment = [text: string, cls: "text" | "key" | "value" | "dim"];

// --- GitHub data -------------------------------------------------------------

const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
if (!token) {
  console.error("Set GITHUB_TOKEN (locally: GITHUB_TOKEN=$(gh auth token) bun scripts/card.ts)");
  process.exit(1);
}

async function graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "profile-card-script",
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || json.errors || !json.data) {
    throw new Error(`GitHub GraphQL failed (${res.status}): ${JSON.stringify(json.errors ?? json)}`);
  }
  return json.data;
}

type UserData = {
  user: {
    createdAt: string;
    followers: { totalCount: number };
    pullRequests: { totalCount: number };
    issues: { totalCount: number };
    repositories: {
      totalCount: number;
      nodes: { stargazerCount: number }[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };
};

async function fetchStats() {
  let stars = 0;
  let cursor: string | null = null;
  let first: UserData["user"] | undefined;
  do {
    const data: UserData = await graphql<UserData>(
      `query($login: String!, $cursor: String) {
        user(login: $login) {
          createdAt
          followers { totalCount }
          pullRequests { totalCount }
          issues { totalCount }
          repositories(ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, first: 100, after: $cursor) {
            totalCount
            nodes { stargazerCount }
            pageInfo { hasNextPage endCursor }
          }
        }
      }`,
      { login: LOGIN, cursor },
    );
    first ??= data.user;
    stars += data.user.repositories.nodes.reduce((sum, r) => sum + r.stargazerCount, 0);
    cursor = data.user.repositories.pageInfo.hasNextPage ? data.user.repositories.pageInfo.endCursor : null;
  } while (cursor);

  // contributionsCollection covers at most one year, so ask for every year since joining at once.
  const startYear = new Date(first.createdAt).getUTCFullYear();
  const thisYear = new Date().getUTCFullYear();
  const years = Array.from({ length: thisYear - startYear + 1 }, (_, i) => startYear + i);
  const commitData = await graphql<{ user: Record<string, { totalCommitContributions: number }> }>(
    `query($login: String!) {
      user(login: $login) {
        ${years
          .map(
            (y) =>
              `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { totalCommitContributions }`,
          )
          .join("\n")}
      }
    }`,
    { login: LOGIN },
  );
  const commits = years.reduce((sum, y) => sum + commitData.user[`y${y}`].totalCommitContributions, 0);

  return {
    createdAt: new Date(first.createdAt),
    repos: first.repositories.totalCount,
    stars,
    followers: first.followers.totalCount,
    prs: first.pullRequests.totalCount,
    issues: first.issues.totalCount,
    commits,
  };
}

/** "14 years, 1 month, 25 days" between two dates. */
function uptime(from: Date, to = new Date()): string {
  let years = to.getUTCFullYear() - from.getUTCFullYear();
  let months = to.getUTCMonth() - from.getUTCMonth();
  let days = to.getUTCDate() - from.getUTCDate();
  if (days < 0) {
    months -= 1;
    days += new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 0)).getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return [unit(years, "year"), unit(months, "month"), unit(days, "day")].join(", ");
}

// --- Lines -------------------------------------------------------------------

/** `key: ....... value`, exactly `width` characters wide. */
function leader(key: string, value: string, width: number): Segment[] {
  const dots = width - key.length - value.length - 3;
  if (dots < 1) throw new Error(`"${key}: ${value}" does not fit in ${width} characters`);
  return [
    [key, "key"],
    [":", "text"],
    [` ${".".repeat(dots)} `, "dim"],
    [value, "value"],
  ];
}

function rule(title: string): Segment[] {
  const head = title ? `─ ${title} ` : "";
  return [[head + "─".repeat(INFO_COLS - head.length), "text"]];
}

function infoLines(stats: Awaited<ReturnType<typeof fetchStats>>): Segment[][] {
  const fmt = (n: number) => n.toLocaleString("en-US");
  const row = (key: string, value: string): Segment[] => [[". ", "dim"], ...leader(key, value, INFO_COLS - 2)];
  const half = 26;
  const pair = (k1: string, v1: string, k2: string, v2: string): Segment[] => [
    [". ", "dim"],
    ...leader(k1, v1, half),
    [" | ", "dim"],
    ...leader(k2, v2, INFO_COLS - 2 - half - 3),
  ];
  const blank: Segment[] = [];

  return [
    [[`${PROMPT} `, "text"], ["─".repeat(INFO_COLS - PROMPT.length - 1), "text"]],
    ...ABOUT.map((entry) =>
      entry ? row(entry[0], entry[1].replace("{uptime}", uptime(stats.createdAt))) : blank
    ),
    blank,
    rule("Contact"),
    ...CONTACT.map(([k, v]) => row(k, v)),
    blank,
    rule("GitHub Stats"),
    pair("Repos", fmt(stats.repos), "Stars", fmt(stats.stars)),
    pair("Commits", fmt(stats.commits), "Followers", fmt(stats.followers)),
    pair("PRs", fmt(stats.prs), "Issues", fmt(stats.issues)),
    blank,
    [[`${PROMPT}:~$ `, "text"]],
  ];
}

// --- SVG ---------------------------------------------------------------------

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&#160;");

function textLine(x: number, y: number, segments: Segment[]): string {
  const chars = segments.reduce((n, [t]) => n + t.length, 0);
  if (!chars) return "";
  const spans = segments.map(([t, cls]) => `<tspan class="${cls}">${escape(t)}</tspan>`).join("");
  return `<text x="${x}" y="${y}" textLength="${(chars * CHAR_W).toFixed(1)}" lengthAdjust="spacingAndGlyphs">${spans}</text>`;
}

function render(theme: Theme, portrait: string[], info: Segment[][]): string {
  const artCols = Math.max(...portrait.map((l) => l.length));
  const rows = Math.max(portrait.length, info.length);
  const infoX = PAD + artCols * CHAR_W + GAP;
  const width = Math.ceil(infoX + INFO_COLS * CHAR_W + PAD);
  const height = PAD * 2 + rows * LINE_H;
  const baseline = (i: number) => PAD + FONT_SIZE + i * LINE_H;

  const art = portrait.map((l, i) => textLine(PAD, baseline(i), [[l.padEnd(artCols), "text"]]));
  const text = info.map((segments, i) => textLine(infoX, baseline(i), segments));

  // Blinking block cursor after the prompt on the last line.
  const last = info.length - 1;
  const promptChars = info[last].reduce((n, [t]) => n + t.length, 0);
  const cursor = `<rect class="cursor" x="${(infoX + promptChars * CHAR_W).toFixed(1)}" y="${baseline(last) - FONT_SIZE + 3}" width="${CHAR_W}" height="${FONT_SIZE + 1}"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace" font-size="${FONT_SIZE}">
<style>
.text { fill: ${theme.text}; }
.key { fill: ${theme.key}; }
.value { fill: ${theme.value}; }
.dim { fill: ${theme.dim}; }
.cursor { fill: ${theme.text}; animation: blink 1.1s step-end infinite; }
@keyframes blink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }
</style>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="${theme.bg}" stroke="${theme.border}"/>
${[...art, ...text, cursor].filter(Boolean).join("\n")}
</svg>
`;
}

/** A small square contact icon in the card's colours. */
function renderIcon(theme: Theme, icon: Icon): string {
  const size = 44;
  const glyph = 22;
  const shapes = icon.fill
    ? `<g fill="${theme.text}">${icon.fill}</g>`
    : `<g fill="none" stroke="${theme.text}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon.stroke}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
<rect x="0.5" y="0.5" width="${size - 1}" height="${size - 1}" rx="10" fill="${theme.bg}" stroke="${theme.border}"/>
<g transform="translate(${(size - glyph) / 2} ${(size - glyph) / 2}) scale(${glyph / 24})">${shapes}</g>
</svg>
`;
}

// --- Main --------------------------------------------------------------------

const outDir = new URL("../profile-card/", import.meta.url);
const portrait = (await Bun.file(new URL("portrait.txt", outDir)).text()).trimEnd().split("\n");
const stats = await fetchStats();
const info = infoLines(stats);

for (const [name, theme] of Object.entries(THEMES)) {
  await Bun.write(new URL(`card-${name}.svg`, outDir), render(theme, portrait, info));
  for (const icon of ICONS) {
    await Bun.write(new URL(`icon-${icon.name}-${name}.svg`, outDir), renderIcon(theme, icon));
  }
}
console.log("Wrote the profile card and contact icons to profile-card/", stats);
