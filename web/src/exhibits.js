import exhibits from './exhibits.json';

const tray = document.querySelector('#exhibit-tray');
const player = document.querySelector('#tour-player');
const toggle = document.querySelector('#btn-tour-video');
const body = player.querySelector('.screen-content');
const source = player.querySelector('a');
function closeTour() {
  body.querySelector('video')?.pause();
  body.replaceChildren();
  player.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
}
function open(title, media, url) {
  closeTour();
  player.querySelector('strong').textContent = title;
  source.hidden = !url;
  if (url) source.href = url;
  player.hidden = false;
  body.append(media);
}
function showTour() {
  const video = document.createElement('video');
  video.controls = video.muted = video.playsInline = true;
  video.src = '/backgrounds/lab_intro.mp4';
  open('環境導覽', video);
  toggle.setAttribute('aria-expanded', 'true');
  video.onended = closeTour;
  video.play().catch(() => {});
}
let youtubeReady;
function watchEnd(frame) {
  if (!youtubeReady) youtubeReady = new Promise(resolve => {
    if (window.YT?.Player) return resolve();
    window.onYouTubeIframeAPIReady = resolve;
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    document.head.append(script);
  });
  youtubeReady.then(() => {
    if (frame.isConnected) new YT.Player(frame, {events: {
      onStateChange(event) { if (event.data === 0 && frame.isConnected) closeTour(); }
    }});
  });
}
function showExhibit(item) {
  const embed = item.kind === 'embed';
  const media = document.createElement(embed ? 'iframe' : 'img');
  if (embed) {
    media.title = item.title;
    media.allow = 'autoplay; fullscreen';
    media.allowFullscreen = true;
    media.src = item.src + '?enablejsapi=1&autoplay=1&mute=1&playsinline=1&origin=' + encodeURIComponent(location.origin);
  } else {
    media.src = item.src;
    media.alt = item.title + '官網研究圖例';
  }
  open(item.title, media, item.source);
  if (embed) watchEnd(media);
}
toggle.onclick = () => body.querySelector('video') ? closeTour() : showTour();
player.querySelector('button').onclick = closeTour;

export function updateExhibits(text) {
  const matches = exhibits.filter(item => item.showCard !== false && item.keywords.some(word => text.toLowerCase().includes(word.toLowerCase())));
  if (tray.dataset.matches === JSON.stringify(matches.map(item => item.src))) return;
  tray.dataset.matches = JSON.stringify(matches.map(item => item.src));
  tray.replaceChildren();
  for (const item of matches) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-chip';
    button.textContent = (item.kind === 'embed' ? '▷ ' : '▧ ') + item.title;
    button.title = '開啟研究展示卡';
    button.onclick = () => showExhibit(item);
    tray.append(button);
  }
}
export function beginMediaTurn(question, stop) {

  closeTour();
  updateExhibits(question);
  if (stop?.id === 'document') return showExhibit(exhibits.find(item => item.kind === 'embed'));
  if (stop?.id === 'overview') showTour();
}
