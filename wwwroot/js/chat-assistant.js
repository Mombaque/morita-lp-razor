import { createPhotoPile } from './chat-photos.js';
import { clearSession, hasSession, restoreSession, sendMessage, submitRequest } from './chat-session.js';
import { formatPhone, isValidPhone } from './phone.js';

const WHATSAPP_PHONE = window.MORITA_WHATSAPP_PHONE || '5515981079332';
const MESSAGE_MAX_LENGTH = 1000;
const WHATSAPP_CONTEXT_MAX_LENGTH = 500;
const RATE_LIMIT_STATUS = 429;
const CONFLICT_STATUS = 409;
const CONFIRMATION_ACTION = 'Confirmation';
const REQUEST_SAVED_ACTION = 'RequestSaved';
const SUBMITTED_STATUS = 'Submitted';

const SUBMITTED = 'Pedido recebido! A equipe vai te chamar no WhatsApp. Se quiser mudar algo, escreva aqui.';
const TALK_TO_PERSON = 'Falar com uma pessoa';
const CONTINUE_ON_WHATSAPP = 'Continuar no WhatsApp';

const WELCOME = 'Olá! Sou o assistente virtual da Morita. O que você procura?';

const SUGGESTIONS = {
  'jiu-jitsu': ['Quais marcas de kimono vocês têm?', 'Qual tamanho de kimono eu uso?', 'Tem kimono infantil?', 'Quanto custa uma rashguard?'],
  'muay-thai': ['Quanto custa um shorts de Muay Thai?', 'Vocês têm luvas?', 'Quais equipamentos de proteção vocês têm?', 'Estou começando. O que preciso?'],
  home: ['Quais marcas de kimono vocês têm?', 'Qual tamanho de kimono eu uso?', 'Quanto custa uma rashguard?', 'Vocês têm luvas de Muay Thai?'],
};

const ERRORS = {
  send: 'Não consegui responder agora.',
  limit: 'O chat atingiu o limite de mensagens por enquanto. Continue com a gente pelo WhatsApp.',
  required: 'Preencha seu nome e WhatsApp.',
  phone: 'Informe um WhatsApp com DDD, por exemplo (15) 99999-9999.',
  privacy: 'Confirme o uso dos seus dados para enviar.',
  submit: 'Não foi possível enviar agora. Tente de novo ou chame no WhatsApp.',
  outdated: 'O resumo mudou. Mande uma mensagem no chat pedindo o resumo atualizado.',
};

const state = {
  busy: false,
  loaded: false,
  opener: null,
  submitted: false,
  confirmation: null,
  customerMessages: [],
};

let elements = {};

document.addEventListener('DOMContentLoaded', () => {
  document.body.insertAdjacentHTML('beforeend', renderWidget());
  const root = document.getElementById('chat-assistant');
  const find = selector => root.querySelector(selector);
  elements = {
    launcher: document.querySelector('.chat-launcher'),
    root,
    log: find('.chat-log'),
    suggestions: find('.chat-suggestions'),
    composer: find('.chat-composer'),
    input: find('.chat-composer textarea'),
    send: find('.chat-composer button'),
    whatsapp: find('[data-chat-whatsapp]'),
    whatsappLabel: find('[data-chat-whatsapp] span'),
  };
  bindEvents();
});

function renderWidget() {
  return `
    <button class="chat-launcher" type="button" data-chat-open aria-expanded="false" aria-controls="chat-assistant" data-track-event="chat_open" data-track-category="chat">
      <i class="fas fa-comments" aria-hidden="true"></i>
      <span>Tirar dúvidas</span>
    </button>
    <section class="chat-panel" id="chat-assistant" role="dialog" aria-labelledby="chat-title" hidden>
      <header class="chat-header">
        <div>
          <h2 id="chat-title">Atendimento Morita</h2>
          <p>Assistente virtual com IA</p>
        </div>
        <button class="chat-restart" type="button" data-chat-restart aria-label="Começar nova conversa"><i class="fas fa-rotate-right" aria-hidden="true"></i></button>
        <button class="chat-close" type="button" data-chat-close aria-label="Fechar chat">&times;</button>
      </header>
      <div class="chat-log" role="log" aria-live="polite" tabindex="0" aria-label="Conversa"></div>
      <div class="chat-suggestions"></div>
      <form class="chat-composer">
        <label class="sr-only" for="chat-message">Sua mensagem</label>
        <textarea id="chat-message" rows="1" maxlength="${MESSAGE_MAX_LENGTH}" placeholder="Digite sua dúvida"></textarea>
        <button type="submit" aria-label="Enviar mensagem"><i class="fas fa-paper-plane" aria-hidden="true"></i></button>
      </form>
      <p class="chat-notice">Ao enviar, você conversa com uma IA, que pode errar. A equipe confirma preços e tamanhos. Se você informar nome e WhatsApp, eles são usados para entrar em contato. <a href="/Privacidade" target="_blank" rel="noopener">Privacidade</a></p>
      <a class="chat-human" data-chat-whatsapp target="_blank" rel="noopener noreferrer" data-track-event="whatsapp_catalog_click" data-track-category="chat">
        <i class="fab fa-whatsapp" aria-hidden="true"></i> <span>${TALK_TO_PERSON}</span>
      </a>
    </section>
  `;
}

function bindEvents() {
  document.addEventListener('click', event => {
    const opener = event.target instanceof Element ? event.target.closest('[data-chat-open]') : null;
    if (opener) openChat(opener);
  });
  elements.root.querySelector('[data-chat-close]').addEventListener('click', closeChat);
  elements.root.querySelector('[data-chat-restart]').addEventListener('click', restartChat);
  elements.root.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeChat();
  });
  elements.whatsapp.addEventListener('click', updateWhatsAppLink);
  elements.whatsapp.addEventListener('auxclick', updateWhatsAppLink);
  updateWhatsAppLink();

  elements.composer.addEventListener('submit', event => {
    event.preventDefault();
    sendFromInput();
  });
  elements.input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    sendFromInput();
  });
  elements.input.addEventListener('input', resizeInput);
  elements.suggestions.addEventListener('click', event => {
    const suggestion = event.target.closest('button');
    if (suggestion) ask(suggestion.textContent);
  });
}

async function openChat(opener) {
  state.opener = opener;
  elements.root.hidden = false;
  elements.launcher.setAttribute('aria-expanded', 'true');
  document.body.classList.add('chat-open');
  elements.input.focus({ preventScroll: true });

  if (!state.loaded) await loadConversation();
}

function closeChat() {
  elements.root.hidden = true;
  elements.launcher.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('chat-open');
  state.opener?.focus();
}

async function loadConversation() {
  state.loaded = true;
  if (!hasSession()) {
    showWelcome();
    return;
  }

  setBusy(true);
  try {
    const conversation = await restoreSession();
    if (conversation) showConversation(conversation);
    else showWelcome();
  } catch {
    state.loaded = false;
    elements.log.replaceChildren();
    addFailure(ERRORS.send, () => loadConversation());
  } finally {
    setBusy(false);
  }
}

function showWelcome() {
  elements.log.replaceChildren();
  addMessage('assistant', WELCOME);
  const suggestions = SUGGESTIONS[getPageCategory()].map(text => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    return button;
  });
  elements.suggestions.replaceChildren(...suggestions);
}

function showConversation(conversation) {
  elements.log.replaceChildren();
  conversation.messages.forEach(message => {
    addMessage(message.role, message.content);
    addPhotos(message);
    if (message.role === 'user') state.customerMessages.push(message.content);
  });

  if (conversation.status !== SUBMITTED_STATUS) {
    showConfirmation(conversation);
    return;
  }

  markSubmitted();
  addMessage('assistant', SUBMITTED);
}

function restartChat() {
  if (state.busy) return;
  clearSession();
  state.confirmation = null;
  state.customerMessages = [];
  state.submitted = false;
  elements.whatsappLabel.textContent = TALK_TO_PERSON;
  showWelcome();
  elements.input.focus();
}

function sendFromInput() {
  const text = elements.input.value.trim();
  if (!text || state.busy) return;
  elements.input.value = '';
  resizeInput();
  ask(text);
}

function ask(text) {
  if (state.busy) return false;
  if (state.customerMessages.length === 0) dispatch('morita:chat-start');

  elements.suggestions.replaceChildren();
  state.customerMessages.push(text);
  addMessage('user', text);
  deliver(createId(), text);
  return true;
}

async function deliver(messageId, text) {
  setBusy(true);
  const typing = addTyping();

  try {
    const turn = await sendMessage(messageId, text);
    typing.remove();
    addMessage('assistant', turn.message.content);
    addPhotos(turn.message);
    if (turn.actionType === REQUEST_SAVED_ACTION) completeRequest(turn.draft?.items || []);
    else showConfirmation(turn);
  } catch (error) {
    typing.remove();
    if (error.status === RATE_LIMIT_STATUS) addFailure(ERRORS.limit);
    else addFailure(ERRORS.send, () => deliver(messageId, text));
  } finally {
    setBusy(false);
  }
}

// A turn that does not touch the draft returns no confirmation, but the one on
// screen stays valid while the revision is the same.
function showConfirmation({ actionType, summary, confirmationToken, draftRevision, draft }) {
  if (actionType !== CONFIRMATION_ACTION) {
    if (state.confirmation?.revision !== draftRevision) removeConfirmation();
    return;
  }

  removeConfirmation();
  state.confirmation = { token: confirmationToken, revision: draftRevision, items: draft?.items || [], summary: getSummaryLines(summary) };
  elements.log.append(createConfirmationCard());
  scrollToEnd();
}

function removeConfirmation() {
  state.confirmation = null;
  elements.log.querySelector('.chat-confirmation')?.remove();
}

function getSummaryLines(summary) {
  return summary.split('\n').slice(1, -1);
}

function createConfirmationCard() {
  const form = document.createElement('form');
  form.className = 'chat-confirmation';
  form.noValidate = true;
  form.innerHTML = `
    <h3>Seu pedido de consulta</h3>
    <ul></ul>
    <label>Nome <input name="customerName" autocomplete="name" maxlength="120"></label>
    <label>WhatsApp <input name="customerPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(15) 99999-9999"></label>
    <label class="chat-consent">
      <input name="acceptedPrivacyPolicy" type="checkbox">
      <span>Concordo em compartilhar esses dados para a Morita entrar em contato. <a href="/Privacidade" target="_blank" rel="noopener">Política de Privacidade</a></span>
    </label>
    <p class="chat-form-error" role="alert" hidden></p>
    <button type="submit">Enviar para a equipe</button>
    <small>Não é uma compra e não gera cobrança.</small>
  `;
  form.querySelector('ul').append(...state.confirmation.summary.map(line => {
    const item = document.createElement('li');
    item.textContent = line.replace(/^\d+\. /, '');
    return item;
  }));
  form.elements.customerPhone.addEventListener('input', event => {
    event.target.value = formatPhone(event.target.value);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    submitConfirmation(form);
  });
  return form;
}

async function submitConfirmation(form) {
  const name = form.elements.customerName.value.trim();
  const phone = form.elements.customerPhone.value.trim();
  const problem = getContactProblem(name, phone, form.elements.acceptedPrivacyPolicy.checked);
  showFormError(form, problem);
  if (problem || state.busy) return;

  const confirmation = state.confirmation;
  const button = form.querySelector('button');
  button.disabled = true;
  button.textContent = 'Enviando...';
  setBusy(true);

  try {
    await submitRequest(confirmation, { name, phone, idempotencySuffix: createIdempotencySuffix(name, phone) });
    completeRequest(confirmation.items);
    addMessage('assistant', SUBMITTED);
  } catch (error) {
    showFormError(form, error.status === CONFLICT_STATUS ? ERRORS.outdated : ERRORS.submit);
    button.disabled = false;
    button.textContent = 'Enviar para a equipe';
  } finally {
    setBusy(false);
  }
}

function getContactProblem(name, phone, accepted) {
  if (!name || !phone) return ERRORS.required;
  if (!isValidPhone(phone)) return ERRORS.phone;
  return accepted ? null : ERRORS.privacy;
}

// A corrected contact is a new submission; an unchanged one is a retry.
function createIdempotencySuffix(name, phone) {
  const source = `${name}|${phone}`;
  let hash = 0;
  for (const character of source) hash = (hash * 31 + character.codePointAt(0)) >>> 0;
  return hash.toString(36);
}

function showFormError(form, message) {
  const error = form.querySelector('.chat-form-error');
  error.textContent = message || '';
  error.hidden = !message;
}

function completeRequest(items) {
  removeConfirmation();
  if (state.submitted) return;

  markSubmitted();
  dispatch('morita:lead', {
    modality: items[0]?.modality,
    itemCount: items.length,
    productTypes: [...new Set(items.map(item => item.productType))].join(', '),
  });
}

function markSubmitted() {
  state.submitted = true;
  elements.whatsappLabel.textContent = CONTINUE_ON_WHATSAPP;
}

function addMessage(role, text) {
  const message = document.createElement('p');
  message.className = `chat-message chat-message-${role === 'user' ? 'user' : 'assistant'}`;
  message.textContent = text;
  elements.log.append(message);
  scrollToEnd();
  return message;
}

function addPhotos({ models = [] }) {
  const pile = createPhotoPile(models, ask);
  if (!pile) return;
  elements.log.append(pile);
  scrollToEnd();
}

function addTyping() {
  const typing = addMessage('assistant', '');
  typing.classList.add('chat-typing');
  typing.innerHTML = '<span class="sr-only">Digitando</span><i></i><i></i><i></i>';
  scrollToEnd();
  return typing;
}

function addFailure(text, retry = null) {
  const failure = addMessage('assistant', text);
  failure.classList.add('chat-failure');
  if (!retry) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Tentar de novo';
  button.addEventListener('click', () => {
    if (state.busy) return;
    failure.remove();
    retry();
  });
  failure.append(' ', button);
}

function updateWhatsAppLink() {
  const lines = [state.submitted ? 'Olá, Morita! Enviei um pedido pelo chat do site.' : 'Olá, Morita! Vim pelo chat do site.'];
  if (state.confirmation) lines.push(...state.confirmation.summary);
  else if (!state.submitted && state.customerMessages.length > 0) lines.push(state.customerMessages.at(-1).slice(0, WHATSAPP_CONTEXT_MAX_LENGTH));
  elements.whatsapp.href = `https://wa.me/${WHATSAPP_PHONE}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function setBusy(busy) {
  state.busy = busy;
  elements.send.disabled = busy;
}

function resizeInput() {
  elements.input.style.height = 'auto';
  elements.input.style.height = `${Math.min(elements.input.scrollHeight, 120)}px`;
}

function scrollToEnd() {
  elements.log.scrollTop = elements.log.scrollHeight;
}

function dispatch(name, detail = {}) {
  document.dispatchEvent(new CustomEvent(name, { detail }));
}

function createId() {
  if (window.crypto.randomUUID) return window.crypto.randomUUID();
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function getPageCategory() {
  if (document.body.classList.contains('jiu-jitsu-page')) return 'jiu-jitsu';
  if (document.body.classList.contains('muay-thai-page')) return 'muay-thai';
  return 'home';
}
