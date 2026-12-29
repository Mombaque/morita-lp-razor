const API_BASE_URL = (window.API_BASE_URL || 'https://morita-api.fly.dev').replace(/\/$/, '');
const PILE_SIZE = 3;

const PRICE_FORMAT = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 0 });

// onPick receives the customer's message and returns whether the chat accepted it.
export function createPhotoPile(models, onPick) {
  const withPhotos = models.filter(model => model.photos.length > 0);
  const slides = withPhotos.flatMap(model => model.photos.map(photo => ({ model, photo })));
  if (slides.length === 0) return null;

  const covers = withPhotos.length > 1 ? withPhotos.map(model => ({ model, photo: model.photos[0] })) : slides;
  const pile = document.createElement('button');
  pile.type = 'button';
  pile.className = 'chat-pile';
  pile.append(...covers.slice(0, PILE_SIZE).reverse().map(slide => createImage(slide, '')));

  const label = document.createElement('span');
  label.textContent = getPileLabel(withPhotos.length, slides.length);
  pile.append(label);
  pile.setAttribute('aria-label', `Abrir fotos: ${withPhotos.map(model => model.name).join(', ')}`);
  pile.addEventListener('click', () => openViewer(slides, onPick));
  return pile;
}

function getPileLabel(modelCount, photoCount) {
  if (modelCount > 1) return `${modelCount} modelos`;
  return photoCount > 1 ? `${photoCount} fotos` : 'Ver foto';
}

function openViewer(slides, onPick) {
  const viewer = document.createElement('dialog');
  viewer.className = 'chat-viewer';
  viewer.setAttribute('aria-label', 'Fotos dos modelos');
  viewer.innerHTML = `
    <header>
      <span class="chat-viewer-count" aria-live="polite"></span>
      <button class="chat-viewer-close" type="button" aria-label="Fechar fotos">&times;</button>
    </header>
    <div class="chat-viewer-rail" tabindex="0" role="group" aria-label="Fotos"></div>
    <button class="chat-viewer-previous" type="button" aria-label="Foto anterior"><i class="fas fa-chevron-left" aria-hidden="true"></i></button>
    <button class="chat-viewer-next" type="button" aria-label="Próxima foto"><i class="fas fa-chevron-right" aria-hidden="true"></i></button>
    <footer>
      <div class="chat-viewer-thumbs"></div>
      <div class="chat-viewer-model"><strong></strong><span></span><small></small></div>
      <button class="chat-viewer-pick" type="button">Quero este</button>
    </footer>
  `;

  const find = selector => viewer.querySelector(selector);
  const rail = find('.chat-viewer-rail');
  const thumbs = slides.map((slide, index) => {
    const thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.setAttribute('aria-label', `Foto ${index + 1}: ${slide.model.name}`);
    thumb.append(createImage(slide, ''));
    thumb.addEventListener('click', () => goTo(index));
    return thumb;
  });
  rail.append(...slides.map(slide => createImage(slide, slide.model.name)));
  find('.chat-viewer-thumbs').append(...thumbs);
  viewer.classList.toggle('chat-viewer-single', slides.length === 1);

  let current = 0;

  function goTo(index) {
    const target = (index + slides.length) % slides.length;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    rail.scrollTo({ left: target * rail.clientWidth, behavior });
  }

  function showCurrent() {
    const { model } = slides[current];
    find('.chat-viewer-count').textContent = `${current + 1} de ${slides.length}`;
    find('.chat-viewer-model strong').textContent = model.name;
    find('.chat-viewer-model span').textContent = model.price ? `a partir de ${PRICE_FORMAT.format(model.price)}` : '';
    find('.chat-viewer-model small').textContent = [model.category, describeSizes(model.sizes)].filter(Boolean).join(' · ');
    thumbs.forEach((thumb, index) => thumb.setAttribute('aria-current', String(index === current)));
    const strip = find('.chat-viewer-thumbs');
    strip.scrollLeft = thumbs[current].offsetLeft - (strip.clientWidth - thumbs[current].offsetWidth) / 2;
  }

  rail.addEventListener('scroll', () => {
    const index = Math.round(rail.scrollLeft / rail.clientWidth);
    if (index === current || !slides[index]) return;
    current = index;
    showCurrent();
  });
  viewer.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    goTo(current + (event.key === 'ArrowRight' ? 1 : -1));
  });
  find('.chat-viewer-previous').addEventListener('click', () => goTo(current - 1));
  find('.chat-viewer-next').addEventListener('click', () => goTo(current + 1));
  find('.chat-viewer-close').addEventListener('click', () => viewer.close());
  find('.chat-viewer-pick').addEventListener('click', () => {
    if (onPick(createPickMessage(slides[current].model))) viewer.close();
  });
  viewer.addEventListener('close', () => viewer.remove());

  document.body.append(viewer);
  viewer.showModal();
  showCurrent();
}

function createPickMessage({ name, category, sizes }) {
  const product = [category, name].filter(Boolean).join(' ');
  return sizes.length === 1 ? `Quero este: ${product}, tamanho ${sizes[0]}` : `Quero este: ${product}`;
}

function describeSizes(sizes) {
  if (sizes.length === 0) return '';
  return `${sizes.length === 1 ? 'tamanho' : 'tamanhos'} ${sizes.join(', ')}`;
}

function createImage({ photo }, alt) {
  const image = document.createElement('img');
  image.src = `${API_BASE_URL}/v1/storefront/assistant/photos/${photo.id}`;
  image.alt = alt;
  image.width = photo.width;
  image.height = photo.height;
  image.decoding = 'async';
  return image;
}
