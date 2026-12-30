// 차례로 본 화면들에서 동작 하나가 무엇을 바꿨는지 가려낸다. 시각이나 타이머처럼 저절로 바뀌는 것은 동작의 결과로 세지 않는다.

export const shortPath = (path) => path.replace(/^\/(?=[?#])/, ''); // '/#/guide' → '#/guide'
export const routeOf = (screen) => shortPath(screen.route);
const placeOf = (screen) => `${routeOf(screen)}\n${screen.title}`;

const MAX_FIGURES = 50;
const SLACK = 300; // 같은 일도 컴퓨터가 바쁘면 이만큼 이르거나 늦게 보일 수 있다
const CALM_FOR = 3900; // 저절로 바뀌던 화면이 이만큼 그대로면 다 바뀐 것으로 본다. 동작한 뒤 지켜보는 시간보다 길어야 그동안 다른 일이 끼어들지 않는다
const MAX_GAP = 1200; // 지켜본 간격이 이보다 길면 그사이에 나왔다 사라진 것을 놓쳤을 수 있다
const HALF_DAY = 12 * 60 * 60;
const CLOCK = /(?<![\d:])(\d{1,2})(?::(\d{2})(?::(\d{2}))?(?![\d:])|시 ?(\d{1,2})분(?: ?(\d{1,2})초)?)/g;

// 지금 시각을 적은 글자는 같은 코드라도 열 때마다 다르다. 지금과 20초 넘게 다르면 타이머의 '05:00' 같은 진짜 내용이므로 그대로 둔다.
export function hideClock(text, [hour, minute, second]) {
  const now = (hour % 12) * 3600 + minute * 60 + second;
  return text.replace(CLOCK, (found, shownHour, ...parts) => {
    const shownMinute = Number(parts[0] ?? parts[2]);
    const shownSecond = parts[1] ?? parts[3];
    if (shownHour > 24 || shownMinute > 59) return found;
    const shown = (shownHour % 12) * 3600 + shownMinute * 60 + Number(shownSecond ?? 0);
    const ago = ((now - shown + 20 + HALF_DAY) % HALF_DAY) - 20; // 20초 뒤까지는 음수, 나머지는 모두 지난 시각으로 센다
    return ago <= (shownSecond === undefined ? 79 : 20) ? '(시각)' : found; // 초가 없으면 그 1분 동안은 모두 지금이다
  });
}

// 같은 코드라도 열 때마다 달라지는 글자를 지운다. Date.now()나 그 뒷자리로 만든 접수 번호, 다른 나라의 시각(분과 초는 같다), 걸린 시간이다. at: 그 글자를 본 때.
// '10:30 회의'나 '1.5초' 같은 진짜 내용도 지울 수 있어, 전후의 결과가 달라 보일 때 한 번 더 비교하는 데만 쓴다.
const STAMP = /(?<!\d)(?:\d{1,2}:(\d{2})(?::(\d{2})(?:\.\d+)?)?|\d{6,13})(?!\d)/g;
const ELAPSED = /\d+(?:\.\d+)?(?= ?(?:ms\b|밀리초))|\d+\.\d+(?= ?(?:초|s\b|sec))/g;
export const hideStamps = (text, at) => text.replace(ELAPSED, '(시간)').replace(STAMP, (found, minute, second) => {
  const [stamp, size] = minute ? [(minute * 60 + Number(second ?? 0)) * 1000, 3_600_000] : [Number(found), 10 ** found.length];
  const ago = ((at - stamp) % size + size) % size;
  return ago < (minute && !second ? 90_000 : 30_000) ? '(시각)' : found;
});

// a에만 있는 줄. 같은 줄이 여러 번 나오면 개수까지 센다.
function minus(a, b) {
  const left = new Map();
  for (const line of b) left.set(line, (left.get(line) || 0) + 1);
  return a.filter((line) => {
    const count = left.get(line) || 0;
    if (count) left.set(line, count - 1);
    return !count;
  });
}
// 여러 때에 본 줄을 한데 모은다. 같은 줄은 한 번에 가장 많이 보인 만큼만 남긴다.
const merge = (lists) => lists.reduce((all, list) => [...all, ...minus(list, all)], []);

// 숫자만 다른 글자를 같게 만든다. '24:59'와 '9:58'은 둘 다 '0:0'이 된다.
const masked = (text) => text.replace(/\d+(?:[.,]\d+)*/g, '0');
// 숫자만 바뀌는 줄을 다시 알아보는 이름. 글자 없이 숫자뿐인 줄은 화면의 다른 숫자와 섞이지 않게 앞줄을 붙인다. 첫 번째는 제목이다.
const namesOf = ({ title, lines }) => [title, ...lines].map((text, index, all) => masked(/\p{L}/u.test(text) ? text : `${all[index - 1] ?? ''}\n${text}`));

// 두 때 사이에 숫자만 바뀐 줄의 이름. 1초마다 가는 타이머와 시계가 여기에 든다.
function tickingBetween(earlier, later) {
  const entries = (screen) => { const names = namesOf(screen); return [screen.title, ...screen.lines].map((text, index) => `${names[index]}\r${text}`); };
  const nameIn = (entry) => entry.slice(0, entry.indexOf('\r'));
  const [before, after] = [entries(earlier), entries(later)];
  const gone = new Set(minus(before, after).map(nameIn));
  return [...new Set(minus(after, before).map(nameIn))].filter((name) => gone.has(name));
}

function withoutTicking(screen, ticking) {
  const names = namesOf(screen);
  return { ...screen, title: ticking.has(names[0]) ? masked(screen.title) : screen.title, lines: screen.lines.filter((_, index) => !ticking.has(names[index + 1])) };
}

// 두 새 화면에 같은 글이 같은 수만큼 있는데 그 안의 숫자만 다른가. 글을 고쳤거나 줄이 늘고 준 것은 세지 않는다.
export function figuresDiffer(a = [], b = []) {
  const [one, other] = [a, b].map((lines) => Map.groupBy([...lines].sort(), masked));
  return [...one].some(([text, lines]) => other.get(text)?.length === lines.length && String(other.get(text)) !== String(lines));
}

const linesOf = (screen) => screen.lines;
const statesOf = (screen) => screen.states.map((pair) => pair.join(' '));
// 같은 화면의 다른 때에 버튼이나 입력칸을 다시 알아보는 이름. '다시 보내기 (29초)'처럼 이름 속 숫자만 가는 것은 같은 버튼이다.
export const nameOf = ({ kind, domId, label }) => `${kind} ${domId || masked(label)}`;
const controlsOf = (screen) => JSON.stringify(screen.controls.map(nameOf));
const lookOf = (screen) => JSON.stringify([placeOf(screen), screen.lines, statesOf(screen), controlsOf(screen)]);

// 아무것도 하지 않고 차례로 지켜본 화면들에서 저절로 일어나는 일.
export function describeIdle(views) {
  const lastAge = views.at(-1).age;
  const pairs = views.slice(1).map((view, index) => ({ age: view.age, names: tickingBetween(views[index], view) }));
  const namesIn = (list) => new Set(list.flatMap(({ names }) => names));
  const ticking = namesIn(pairs.filter(({ age }) => age > lastAge - CALM_FOR));
  const plain = views.map((view) => withoutTicking(view, ticking));
  const looks = plain.map(lookOf);
  // 목록의 값이 마지막 값이 된 뒤로 충분히 오래 그대로면 그 차례, 끝까지 바뀌고 있으면 -1.
  const settledAt = (list) => {
    const at = list.findLastIndex((item) => item !== list.at(-1)) + 1;
    return views.length === 1 || lastAge - views[at].age >= CALM_FOR ? at : -1;
  };
  const calmAt = settledAt(looks);
  return {
    views,
    plain, // 숫자가 가는 줄을 뺀 모습
    ticking, // 끝까지 숫자가 가는 줄
    ticked: namesIn(pairs), // 한 번이라도 숫자가 간 줄
    calmAt, // 저절로 바뀌기를 마친 모습의 차례
    still: looks.every((look) => look === looks[0]) && !pairs.some(({ names }) => names.length), // 저절로 바뀌는 것이 하나도 없는가
    readyAt: calmAt >= 0 ? calmAt : settledAt(plain.map(controlsOf)), // 배너처럼 끝없이 바뀌는 것이 있어도, 버튼과 입력칸은 다 나온 차례
    // index번째 모습이 되기까지 저절로 바뀐 것이 있었는가
    changedBefore: (index) => looks.slice(0, index).some((look) => look !== looks[index]),
  };
}

// 가만히 두어도 from부터 to 사이에 보일 수 있는 모습들. 다 바뀐 뒤라면 그 앞의 모습은 다시 나오지 않고, 지켜본 때를 지났으면 마지막 모습 그대로라고 본다.
function aloneBetween({ views, calmAt }, from, to) {
  const calm = calmAt >= 0 && from >= views[calmAt].age ? calmAt : 0;
  const first = Math.max(views.findLastIndex(({ age }) => age <= from - SLACK), calm);
  const last = views.findIndex(({ age }) => age >= to + SLACK);
  const list = views.slice(first, last === -1 ? views.length : last + 1);
  // 느린 컴퓨터에서는 화면을 찍는 동안 한참을 보지 못한다. 그런 때가 끼었으면 언제든 저절로 나온 적이 있는 것은 모두 저절로 나올 수 있다고 본다.
  return list.some(({ age }, index) => index && age - list[index - 1].age > MAX_GAP) ? views.slice(calm) : list;
}

// 그사이 오류나 막힌 요청의 수(count)가 저절로도 느는가.
export function risesAlone(idle, count, before, view) {
  const alone = aloneBetween(idle, before.age, view.age);
  return alone.at(-1)[count] > alone[0][count];
}

// 두 때 사이에 늘고 준 줄. 그동안 저절로 오갈 수 있는 줄은 빼고, 뺀 것이 있으면 unsure로 알린다.
function changesBetween(from, to, alone) {
  const most = merge(alone);
  const least = alone.reduce((all, list) => minus(all, minus(all, list)));
  const comesAndGoes = new Set(minus(most, least));
  const own = (lines) => lines.filter((line) => comesAndGoes.has(line));
  const [grown, shrunk] = [minus(to, from), minus(from, to)];
  const [added, removed] = [minus(grown, minus(own(most), from)), minus(shrunk, minus(own(from), least))];
  return { added, removed, unsure: added.length < grown.length || removed.length < shrunk.length };
}

// 두 때 사이에 뒤로 길어진 줄이 있는가. 한 글자씩 써지는 답변이 그렇다.
export function isGrowing(earlier, later) {
  const gone = minus(earlier.lines, later.lines);
  return minus(later.lines, earlier.lines).some((line) => gone.some((part) => line.startsWith(part)));
}

// 나타난 줄에서 보는 때에 따라 달라지는 부분을 지운다. lists는 차례로 본 화면마다 나타난 줄, last는 마지막 화면이다.
function steady(lists, last, restless) {
  const stays = new Set(last.lines);
  const all = [...new Set(lists.flat())];
  const alike = Map.groupBy(all, masked);
  const growsFrom = (line, others) => others.some((other) => other.length < line.length && line.startsWith(other) && !stays.has(other));
  return lists.map((list, index) => list
    // 한 글자씩 써지는 글은 다 써진 줄만 남긴다. 마지막까지 써지고 있으면 앞부분만 적는다.
    .filter((line) => stays.has(line) || !all.some((other) => other.length > line.length && other.startsWith(line)))
    .map((line) => (index === lists.length - 1 && index && growsFrom(line, lists[index - 1]) ? line.slice(0, 20) : line))
    // 잠깐 보이는 동안에도 숫자가 바뀐 줄(예: '45% 올리는 중')은 숫자를 지운다. '3개 담았어요' 같은 알림의 숫자는 그대로 둔다.
    .map((line) => (!stays.has(line) && (restless || alike.get(masked(line))?.length > 1) ? masked(line) : line)));
}

// 동작 하나의 결과. views는 동작한 직후부터 차례로 본 화면이다. 바로 보인 것과 나중에 보인 것을 한데 모으고 언제 보였는지는 적지 않는다.
// 같은 코드라도 컴퓨터가 바쁘면 보이는 때가 달라지기 때문이다. idle: 같은 화면을 가만히 두었을 때 저절로 일어나는 일.
// next: 동작으로 새로 열린 화면, openedAt: 그 화면을 처음 본 차례. unsure: 누른 때와 저절로 바뀌는 때가 겹쳐, 이 동작 때문인지 알 수 없는 변화가 있었다.
// everything: 새 화면이 열렸어도 달라진 줄까지 적는다.
export function describeEffect(before, views, idle, { everything = false } = {}) {
  const around = views.map((view) => aloneBetween(idle, before.age, view.age));
  const wentAlone = around.at(-1).slice(1).flatMap((view, index) => tickingBetween(around.at(-1)[index], view));
  const running = views.length > 1 ? tickingBetween(...views.slice(-2)) : [];
  const ticking = new Set([...running, ...wentAlone, ...idle.ticking]);
  const plain = (screen) => withoutTicking(screen, ticking);
  const [start, ...after] = [before, ...views].map(plain);
  const alone = around.map((list) => list.map(plain));
  const last = after.at(-1);

  const isSamePlace = (a, b) => placeOf(a) === placeOf(b);
  const moved = after.map((view, index) => !isSamePlace(view, start) && !alone[index].some((other) => isSamePlace(other, view)));
  // '분석하는 중' 같은 화면을 거쳐 가면 마지막에 머무는 화면이 이 동작의 결과다.
  const next = moved.at(-1) ? last : moved[0] ? after[0] : null;

  const effect = {};
  let unsure = false;
  if (next && routeOf(next) !== routeOf(start)) effect.route = routeOf(next);
  if (next && next.title !== start.title) effect.title = next.title;
  if (next && !everything) {
    // 새 화면의 글은 이 동작의 결과가 아니라 그 화면의 내용이다. 숫자는 점수나 합계처럼 이 동작이 계산한 값일 수 있어 적어 둔다.
    const settled = after.findLast((view) => isSamePlace(view, next));
    const figures = minus(settled.lines, start.lines).filter((line) => /\d/.test(line)).slice(0, MAX_FIGURES);
    if (figures.length) effect.figures = figures;
  }
  if (!next || everything) {
    const changed = (read) => after.map((view, index) => changesBetween(read(start), read(view), alone[index].map(read)));
    const lines = changed(linesOf);
    unsure = lines[0].unsure;
    const parts = {
      added: merge(steady(lines.map(({ added }) => added), last, views[0].restless)),
      removed: merge(lines.map(({ removed }) => removed)),
      states: merge(changed(statesOf).map(({ added }) => added)),
    };
    for (const [part, list] of Object.entries(parts)) if (list.length) effect[part] = list;
    if (!effect.added && !effect.removed && alone.at(-1).every((view) => String(view.lines) === String(alone.at(-1)[0].lines))) {
      // 순서만 바뀐 경우. 자리가 바뀐 구간만 적어야 다른 버튼이 늘거나 준 것에 영향을 받지 않는다.
      const differs = (line, index) => line !== start.lines[index];
      const reordered = after.find((view) => view.lines.length === start.lines.length && !minus(view.lines, start.lines).length && view.lines.some(differs))?.lines;
      if (reordered) effect.order = reordered.slice(reordered.findIndex(differs), reordered.findLastIndex(differs) + 1);
    }
  }
  const dialogsBetween = (from, to, list) => {
    const own = list.at(-1).dialogs.slice(list[0].dialogs.length).map(({ message }) => message);
    return to.dialogs.slice(from.dialogs.length).filter(({ message }) => !own.includes(message));
  };
  const dialogs = [...dialogsBetween(start, after[0], alone[0]), ...dialogsBetween(after[0], last, alone.at(-1))];
  if (dialogs.length) effect.dialogs = dialogs;
  const started = running.filter((name) => !idle.ticked.has(name)).map((name) => name.split('\n').at(-1));
  if (started.length) effect.running = started;
  return { effect: Object.keys(effect).length ? effect : null, next, openedAt: next && after.findIndex((view) => isSamePlace(view, next)), unsure };
}
