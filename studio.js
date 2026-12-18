// Keep the academic page as the single source for both layouts.
(function () {
  const view = new URLSearchParams(location.search).get('view');
  let classic = view === 'classic';
  try {
    if (view === 'studio' || classic) localStorage.setItem('homepage-view', view);
    if (!view) classic = localStorage.getItem('homepage-view') === 'classic';
  } catch (_) { /* View links also work without local storage. */ }
  if (classic) return;

  const root = document.querySelector('#studio').content;
  const source = document.querySelector('#layout-content');
  const find = selector => root.querySelector(selector);
  const publications = source.querySelector('#selected-publications');
  const tables = [...publications.nextElementSibling.querySelectorAll('table')];
  const profile = source.querySelector('.imgtable');
  for (const link of profile.querySelectorAll('a')) {
    const target = find('[data-link="'+link.textContent.trim()+'"]');
    if (target) target.href = link.href;
  }
  const highlights = [
    ['FixTalk','ICCV 2025','Talking head generation','figs/FixTalk.png','Best Paper Finalist'],
    ['Animate-X','ICLR 2025','Character animation','figs/animate-x.png'],
    ['Mimir','CVPR 2025','Text-to-video generation','figs/mimir.png']
  ];
  const title = table => table.querySelector('b').textContent.trim();
  for (const [name, venue, topic, image, award] of highlights) {
    const paper = tables.find(t => title(t).startsWith(name+':'));
    if (!paper) continue;
    paper.id = name.toLowerCase();
    const card = document.createElement('a');
    card.href = '#'+paper.id;
    card.innerHTML = `<div class="preview ${paper.id}" style="background-image:url(${image})">
        <span>${venue}</span>${award ? '<span>✧ '+award+'</span>' : ''}
      </div>
      <div class="caption"><div><h3>${name}</h3>${topic}</div><span>↘</span></div>`;
    find('.showcase').append(card);
  }
  const filters = [...root.querySelectorAll('.filters button')];
  function filter(index) {
    filters.forEach((b,i) => b.setAttribute('aria-pressed', i === index));
    for (const table of tables) {
      const video = /^(CoDance|Animate-X|Mimir|SynMotion)/.test(title(table));
      const human = /talk|emotional|Say Anything/i.test(title(table));
      table.hidden = index === 1 ? !human : index === 2 ? !video : false;
    }
  }
  filters.forEach((btn,i) => btn.onclick = () => filter(i));
  for (const link of root.querySelectorAll('.showcase a, .highlights .head a')) link.onclick = () => filter(0);

  const extra = source.querySelectorAll('#selected-publications + ul h2');
  for (const heading of extra) {
    const section = document.createElement('section');
    section.append(heading,heading.nextElementSibling);
    find('.credentials').append(section);
  }
  find('footer').prepend(source.querySelector('.has-text-centered'));
  find('#papers .head').prepend(publications);
  find('#papers').append(...tables);
  find('#news').append(source.querySelector('#news-list'),source.querySelector('#news-toggle'));
  find('.bio').prepend(profile.querySelector('img'));
  find('.bio div').append(...source.querySelectorAll('#layout-content > p'));
  const contacts = document.createElement('p');
  for (const email of profile.textContent.match(/[\w.]+@[\w.]+/g) || []) {
    const a = document.createElement('a');
    a.href = 'mailto:'+email;
    a.textContent = email;
    contacts.append(a,' ');
  }
  find('.bio div').append(contacts);
  document.head.insertAdjacentHTML('beforeend','<meta name="viewport" content="width=device-width, initial-scale=1">');
  document.body.classList.add('studio');
  document.querySelector('#tlayout').replaceWith(root);

  const nav = [...document.querySelectorAll('nav a')];
  function activeSection() {
    const current = nav.filter(a => document.querySelector(a.hash).getBoundingClientRect().top < 160).pop() || nav[0];
    for (const a of nav) a.classList.toggle('current', a === current);
  }
  activeSection();
  window.addEventListener('scroll', activeSection, {passive:true});

  const stage = document.querySelector('.stage');
  const script = document.createElement('script');
  script.src = 'portrait.js';
  const fallback = () => {
    stage.classList.remove('ready');
    stage.querySelector('canvas').hidden = true;
    stage.querySelector('.fallback').append(document.querySelector('.bio img').cloneNode());
  };
  script.onerror = fallback;
  script.onload = () => mountPortrait(stage).catch(fallback);
  document.body.append(script);
})();
