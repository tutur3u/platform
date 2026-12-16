import { check, confetti } from './confetti';
import type { Copy } from './copy';
import { hall } from './hall';
import type { Product } from './icons';
import { signup } from './pricing';

export interface Demos {
  heroMira: string;
  heroCalendar: string;
  notes: string;
  today: string;
  schedule: string;
  personal: string;
  tasks: string;
  assistant: string;
  finance: string;
  meet: string;
  office: string;
  drive: string;
  worlds: string;
  learn: string;
  hive: string;
  mind: string;
}

function slot(name: string, markup: string) {
  return `<div data-demo="${name}" class="slot">${markup}</div>`;
}

function hero(t: Copy, demos: Demos) {
  const frame = (position: string, preview: string, label: string) =>
    `<div class="u ${position}"><div class="in">${preview}</div><div class="ring"></div><b>${label}</b></div>`;
  return `<section class="hero"><div class="wrap">
    <h1>${t.headline} <br>${t.headlineEnd}</h1>
    <div class="words"><div><p>${t.summary}</p><p class="note"><b>Mira</b> ${t.miraNote}</p></div>
      <div class="acts">
        <a class="btn big pop" href="${signup}">${t.start}${confetti()}</a>
        <a class="link" href="#task">${t.follow}</a><small>${t.noCard}</small>
      </div>
    </div>
    <div class="us">
      ${frame('a', slot('hero-you', demos.heroMira), t.you)}
      ${frame('b', slot('hero-team', demos.heroCalendar), t.team)}
      ${frame('c', slot('hero-world', hall(t.hallAlt)), t.world)}
    </div>
  </div></section>`;
}

function story(t: Copy, demos: Demos) {
  const steps = [
    [t.noteHeading, t.noteCopy, slot('step-notes', demos.notes)],
    [t.homeHeading, t.homeCopy, slot('step-home', demos.today)],
    [t.miraHeading, t.miraStep, slot('step-mira', demos.schedule)],
  ];
  return `<section id="task" tabindex="-1" class="follow"><div class="wrap">
    <div class="head"><h2>${t.story}</h2><p>${t.storyIntro}</p></div>
    <div class="steps">
      <div class="track" aria-hidden="true"><i></i><b>${check}</b></div>
      <ol>${steps
        .map(
          ([title, copy, example], i) => `<li class="step s${i + 1}">
        <span class="n" aria-hidden="true">${i + 1}</span><h3>${title}</h3><p>${copy}</p>
        ${example}</li>`
        )
        .join('')}</ol>
    </div>
    <div class="tick">
      <input type="checkbox" id="tick">
      <label for="tick"><span class="box">${check}${confetti(26)}</span><span class="tick-label">${t.checkIt}</span></label>
      <p class="todo">${t.checkHint}</p><p class="done">${t.checked}</p>
      <a class="btn quiet" href="${signup}">${t.ownTask}</a>
    </div>
  </div></section>`;
}

function personal(t: Copy, demos: Demos) {
  return `<section class="ch you"><div class="wrap"><div class="txt">
    <h2>${t.forYou}</h2><p class="lead">${t.personalCopy}</p>
    <a class="btn" href="${signup}">${t.personalStart}</a></div>
    ${slot('phones', demos.personal)}
  </div></section>`;
}

function team(t: Copy, demos: Demos) {
  const cards = [
    {
      id: 'tasks',
      title: 'Tasks',
      width: 'w7',
      color: 'green',
      copy: t.tasksCopy,
      demo: demos.tasks,
      path: '/products/tasks',
      link: t.seeTasks,
    },
    {
      id: 'meet',
      title: 'Meet',
      width: 'w5',
      color: 'purple',
      copy: t.meetCopy,
      demo: demos.meet,
      path: '/meet',
      link: t.seeMeet,
    },
    {
      id: 'mira',
      title: 'Mira <em>Pro</em>',
      width: 'w5',
      color: 'surface',
      copy: t.miraCopy,
      demo: demos.assistant,
      path: '/products/ai',
      link: t.seeMira,
    },
    {
      id: 'finance',
      title: 'Finance',
      width: 'w7',
      color: 'orange',
      copy: t.financeCopy,
      demo: demos.finance,
      path: '/products/finance',
      link: t.seeFinance,
    },
    {
      id: 'office',
      title: t.office,
      width: 'office',
      color: 'yellow',
      copy: t.officeCopy,
      demo: demos.office,
      path: '/products/documents',
      link: t.seeDocs,
    },
  ] satisfies {
    id: Product | 'office';
    title: string;
    width: 'w5' | 'w7' | 'office';
    color: string;
    copy: string;
    demo: string;
    path: string;
    link: string;
  }[];
  return `<section class="ch team"><div class="wrap">
    <div class="head"><h2>${t.forTeam}</h2><p class="lead">${t.teamCopy}</p></div>
    <div class="bento">${cards
      .map(
        ({ id, title, width, color, copy, demo, path, link }) => `
      <article class="card ${width}" style="--bg:var(--${color})">
        <div class="txt"><h3>${title}</h3><p>${copy}</p><a class="link" href="${path}">${link}</a>${id === 'office' ? slot('drive', demos.drive) : ''}</div>
        ${slot(id, demo)}
      </article>`
      )
      .join('')}
    </div>
  </div></section>`;
}

function world(t: Copy, demos: Demos) {
  return `<section class="ch world"><div class="wrap">
    <div class="hero2"><div class="txt"><h2>${t.forWorld}</h2>
      <p class="lead">${t.worldCopy}</p>
      <a href="/worlds" class="btn">${t.seeWorlds}</a>
    </div>${slot('world', demos.worlds)}</div>
    <div class="trio">
      <article class="t3" style="background:var(--yellow)"><h3>${t.education}</h3><p>${t.educationCopy}</p>
        <div class="art">${demos.learn}</div>
      </article>
      <article class="t3" style="background:var(--blue)"><h3>Hive</h3><p>${t.hiveCopy}</p>
        <div class="art">${demos.hive}</div>
      </article>
      <article class="t3" style="background:var(--purple)"><h3>Mind</h3><p>${t.mindCopy}</p>
        <div class="art">${demos.mind}</div>
      </article>
    </div>
  </div></section>`;
}

export function tour(t: Copy, demos: Demos) {
  return (
    hero(t, demos) +
    story(t, demos) +
    personal(t, demos) +
    team(t, demos) +
    world(t, demos)
  );
}
