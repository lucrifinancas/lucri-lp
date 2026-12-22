/** Browser regression tests: all documents and services are fulfilled locally; no external traffic. */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const RECEIPT = 'lucri_lp_qualification_v2';
const FIELDS = ['form_id', 'form_version', 'step_number', 'step_name', 'revenue_band', 'investment_answer', 'lead_status', 'qualification_reason'];
const ORIGIN = 'https://lp.lucrifinancas.com.br';
const fakeName = 'Pessoa Ficticia Teste LP';
const fakeCompany = 'Empresa Ficticia Teste LP';
const fakePhone = '11900000000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const collected = [];
let passed = 0;

/** Model only the documented GTM configuration, not a claim of production Tag Assistant validation. */
function simulatedGTM() {
  const fields = ['form_id', 'form_version', 'step_number', 'step_name', 'revenue_band', 'investment_answer', 'lead_status', 'qualification_reason'];
  const state = {};
  const append = (key, item) => sessionStorage.setItem(key, JSON.stringify([...JSON.parse(sessionStorage.getItem(key) || '[]'), item]));
  const parameters = () => Object.fromEntries(fields.filter(key => state[key] != null).map(key => [key, state[key]]));
  const process = (message) => {
    Object.assign(state, message);
    if (!message.event) return;
    if (message.event === 'gtm.js' && location.pathname === '/obrigado') {
      // Existing GA4/Ads/Meta lead triggers stay page-based, each fires once per load.
      append('__ga4', { event: 'generate_lead', url: location.href, params: parameters() });
      append('__conversions', { platform: 'ga4' });
      append('__conversions', { platform: 'ads' });
      append('__conversions', { platform: 'meta' });
    }
    if (['quiz_step_view', 'quiz_step_answer', 'lp_nao_lead'].includes(message.event)) {
      if (message.event === 'lp_nao_lead' && state.lead_status !== 'nao_lead') return;
      append('__ga4', { event: message.event, url: location.href, params: parameters() });
    }
  };
  window.dataLayer.forEach(process);
  const original = window.dataLayer.push.bind(window.dataLayer);
  window.dataLayer.push = (...messages) => {
    const result = original(...messages);
    messages.forEach(process);
    return result;
  };
}

/** Isolate storage and route every request; contacts and analytics never reach real services. */
async function scenario(start = '/', options = {}) {
  const context = await browser.newContext();
  const posts = [];
  const errors = [];
  await context.addInitScript(({ receiptKey, storageFailure, seed }) => {
    // Model clean URLs locally; do not use HTTP redirects that could escape routing.
    if (location.pathname.endsWith('.html')) history.replaceState(null, '', location.pathname.replace(/\.html$/, ''));
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    const remove = Storage.prototype.removeItem;
    if (seed && !get.call(sessionStorage, '__seeded')) {
      set.call(sessionStorage, receiptKey, JSON.stringify(seed));
      set.call(sessionStorage, '__seeded', '1');
    }
    window.dataLayer = [];
    window.dataLayer.push = function (...items) {
      const previous = JSON.parse(get.call(sessionStorage, '__dl') || '[]');
      set.call(sessionStorage, '__dl', JSON.stringify([...previous, ...items.map(payload => ({ url: location.href, payload }))]));
      return Array.prototype.push.apply(this, items);
    };
    if (storageFailure) {
      Storage.prototype.setItem = function (key, value) { if (key === receiptKey) throw new Error('storage disabled'); return set.call(this, key, value); };
      Storage.prototype.getItem = function (key) { if (key === receiptKey) throw new Error('storage disabled'); return get.call(this, key); };
      Storage.prototype.removeItem = function (key) { if (key === receiptKey) throw new Error('storage disabled'); return remove.call(this, key); };
    }
  }, { receiptKey: RECEIPT, storageFailure: !!options.storageFailure, seed: options.seed || null });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === 'www.googletagmanager.com') {
      return route.fulfill({ contentType: 'text/javascript', body: `(${simulatedGTM.toString()})();` });
    }
    if (url.hostname === 'api.web3forms.com' || url.hostname === 'lucri-leads.lucrifinancas-54e.workers.dev') {
      posts.push({ host: url.hostname, body: request.postDataJSON() });
      if (options.failServices) return route.abort('failed');
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
    }
    if (url.origin === ORIGIN && request.isNavigationRequest()) {
      const clean = url.pathname.replace(/\.html$/, '');
      const file = clean === '/' ? 'index.html' : clean === '/obrigado' ? 'obrigado.html' : clean === '/nao-lead' ? 'nao-lead.html' : null;
      if (file) return route.fulfill({ contentType: 'text/html', body: await readFile(ROOT + file, 'utf8') });
    }
    // Includes Clarity, fonts, images and every unknown service: nothing escapes this harness.
    return route.fulfill({ status: 204, body: '' });
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(ORIGIN + start);
  await page.waitForFunction(() => window.dataLayer && window.dataLayer.push.toString().includes('process'));
  return { context, page, posts, errors };
}

/** Fill contact fields only into the commercial form; mocked integrations preserve their payloads. */
async function contacts(page) {
  await page.evaluate(() => abrirQuiz());
  await page.locator('#q-nome').fill(fakeName);
  await page.locator('#btn-av-1').click();
  await page.locator('#q-wpp').fill(fakePhone);
  await page.locator('#btn-av-2').click();
  await page.locator('#q-empresa').fill(fakeCompany);
  await page.locator('#btn-av-3').click();
  await page.locator('#qs-4 .opcao-btn').first().click();
  await page.locator('#btn-av-4').click();
}

/** Collect only anonymous event logs, not mocked contact request bodies. */
async function logs(page) {
  return page.evaluate(() => ({ dl: JSON.parse(sessionStorage.getItem('__dl') || '[]'), ga4: JSON.parse(sessionStorage.getItem('__ga4') || '[]'), conversions: JSON.parse(sessionStorage.getItem('__conversions') || '[]') }));
}

/** Check privacy and the complete normalized schema of every new message. */
function verifyEvents(log) {
  const tracked = log.dl.filter(row => ['quiz_step_view', 'quiz_step_answer', 'lp_nao_lead'].includes(row.payload.event));
  for (const { payload } of tracked) {
    assert.deepEqual(Object.keys(payload).sort(), ['event', ...FIELDS].sort());
    assert.equal(payload.form_id, 'lucri_lp'); assert.equal(payload.form_version, '2');
  }
  const serialized = JSON.stringify(log);
  for (const personal of [fakeName, fakeCompany, fakePhone, '(11) 9 0000-0000', 'Não sei se estou tendo lucro de verdade']) assert.ok(!serialized.includes(personal));
  for (const row of log.dl.filter(row => row.payload.event === 'quiz_step_view')) {
    for (const field of ['revenue_band', 'investment_answer', 'lead_status', 'qualification_reason']) assert.equal(row.payload[field], null);
  }
}

try {
  for (const [bandIndex, investment, band, status, reason] of [
    [1, null, '30_a_100_mil', 'lead', 'revenue_above_30k'],
    [2, null, '100_a_300_mil', 'lead', 'revenue_above_30k'],
    [3, null, 'acima_300_mil', 'lead', 'revenue_above_30k'],
    [0, 'sim', 'ate_30_mil', 'lead', 'investment_accepted'],
    [0, 'nao', 'ate_30_mil', 'nao_lead', 'investment_declined'],
  ]) {
    const { context, page, posts, errors } = await scenario();
    await contacts(page);
    // A selection alone must not count as a completed answer.
    await page.locator('#qs-5 .opcao-btn').nth(bandIndex).click();
    assert.equal((await logs(page)).dl.filter(row => row.payload.event === 'quiz_step_answer').length, 4);
    await page.locator('#btn-av-5').click();
    if (investment) {
      let current = await logs(page);
      assert.equal(current.dl.filter(row => row.payload.event === 'quiz_step_answer').length, 5);
      assert.equal(current.dl.find(row => row.payload.event === 'quiz_step_answer' && row.payload.step_number === 5).payload.investment_answer, null);
      await page.locator(`#qs-6 [data-value="${investment}"]`).click();
      await page.locator('#btn-av-6').click();
    }
    await page.waitForURL(ORIGIN + (status === 'lead' ? '/obrigado' : '/nao-lead'));
    await page.waitForFunction(() => window.dataLayer.push.toString().includes('process'));
    const log = await logs(page);
    verifyEvents(log);
    const answers = log.dl.filter(row => row.payload.event === 'quiz_step_answer');
    assert.deepEqual(answers.map(row => row.payload.step_number), investment ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5]);
    assert.deepEqual(answers.at(-1).payload, { event: 'quiz_step_answer', form_id: 'lucri_lp', form_version: '2', step_number: investment ? 6 : 5, step_name: investment ? 'investimento' : 'faturamento', revenue_band: band, investment_answer: investment || 'nao_aplicavel', lead_status: status, qualification_reason: reason });
    assert.equal(log.ga4.filter(row => row.event === 'generate_lead').length, status === 'lead' ? 1 : 0);
    assert.equal(log.ga4.filter(row => row.event === 'lp_nao_lead').length, status === 'nao_lead' ? 1 : 0);
    assert.equal(log.conversions.length, status === 'lead' ? 3 : 0);
    assert.equal(posts.length, status === 'lead' ? 2 : 0);
    if (status === 'lead') {
      assert.equal(posts[1].body.nome, fakeName); assert.equal(posts[1].body.origem, 'LP');
      assert.equal(posts[1].body.faturamento, ['Até R$30 mil', 'R$30 mil a R$100 mil', 'R$100 mil a R$300 mil', 'Acima de R$300 mil'][bandIndex]);
      assert.equal(log.ga4.find(row => row.event === 'generate_lead').params.qualification_reason, reason);
      assert.equal(await page.evaluate(key => sessionStorage.getItem(key), RECEIPT), null);
      await page.reload();
      await page.waitForFunction(() => window.dataLayer.push.toString().includes('process'));
      const refreshed = await logs(page);
      assert.equal(refreshed.ga4.filter(row => row.event === 'generate_lead' && row.params.form_version === '2').length, 1);
    }
    assert.deepEqual(errors, []);
    collected.push(...log.ga4); passed++;
    await context.close();
  }

  // Direct visits never prove questionnaire responses, even if legacy lead tags still exist.
  for (const target of ['/nao-lead', '/obrigado']) {
    const { context, page, posts } = await scenario(target);
    const log = await logs(page);
    assert.equal(log.dl.filter(row => row.payload.event === 'quiz_step_answer' || row.payload.event === 'lp_nao_lead').length, 0);
    assert.equal(log.ga4.filter(row => row.params.form_version === '2').length, 0);
    assert.equal(posts.length, 0); passed++; await context.close();
  }

  // Reopening is a view only; revisiting earlier questions must not inherit financial responses.
  {
    const { context, page } = await scenario();
    await contacts(page);
    await page.locator('#qs-5 .opcao-btn').first().click(); await page.locator('#btn-av-5').click();
    await page.locator('#qs-6 [data-value="sim"]').click();
    await page.locator('#qs-6 .btn-voltar').click();
    await page.locator('#qs-5 .btn-voltar').click();
    await page.locator('#btn-av-4').click();
    await page.evaluate(() => { fecharQuiz(); abrirQuiz(); });
    await page.locator('#qs-5 .opcao-btn').nth(1).click(); await page.locator('#btn-av-5').click();
    await page.waitForURL(ORIGIN + '/obrigado');
    await page.waitForFunction(() => window.dataLayer.push.toString().includes('process'));
    const log = await logs(page); verifyEvents(log);
    assert.equal(log.dl.filter(row => row.payload.event === 'quiz_step_answer' && row.payload.step_number === 4).length, 1);
    assert.equal(log.dl.filter(row => row.payload.event === 'quiz_step_answer' && row.payload.step_number === 6).length, 0);
    assert.equal(log.ga4.find(row => row.event === 'generate_lead').params.investment_answer, 'nao_aplicavel');
    passed++; await context.close();
  }

  // Storage failure preserves both commercial requests and the legacy conversion/navigation.
  {
    const { context, page, posts } = await scenario('/', { storageFailure: true });
    await contacts(page); await page.locator('#qs-5 .opcao-btn').nth(1).click(); await page.locator('#btn-av-5').click();
    await page.waitForURL(ORIGIN + '/obrigado');
    await page.waitForFunction(() => window.dataLayer.push.toString().includes('process'));
    assert.equal(posts.length, 2);
    assert.equal((await logs(page)).ga4.filter(row => row.event === 'generate_lead' && row.params.form_version === '2').length, 0);
    passed++; await context.close();
  }

  // Expired, malformed and incompatible handoffs cannot manufacture V2 classifications.
  const validPayload = { form_id: 'lucri_lp', form_version: '2', step_number: 5, step_name: 'faturamento', revenue_band: '30_a_100_mil', investment_answer: 'nao_aplicavel', lead_status: 'lead', qualification_reason: 'revenue_above_30k' };
  for (const seed of [
    { created_at: Date.now() - 11 * 60 * 1000, payload: validPayload },
    { created_at: Date.now() + 60 * 1000, payload: validPayload },
    { created_at: Date.now(), payload: { form_id: 'lucri_lp', form_version: '2', lead_status: 'nao_lead' } },
  ]) {
    const { context, page } = await scenario('/obrigado', { seed });
    assert.equal((await logs(page)).ga4.filter(row => row.params.form_version === '2').length, 0);
    passed++; await context.close();
  }
  // Even an injected storage record can expose only the qualification allowlist.
  {
    const seed = { created_at: Date.now(), payload: { ...validPayload, nome: fakeName, telefone: fakePhone, empresa: fakeCompany } };
    const { context, page } = await scenario('/obrigado', { seed });
    const log = await logs(page); verifyEvents(log);
    assert.equal(log.ga4.find(row => row.event === 'generate_lead').params.form_version, '2');
    const receiptPosition = log.dl.findIndex(row => row.payload.form_id === 'lucri_lp' && !row.payload.event);
    const containerPosition = log.dl.findIndex(row => row.payload.event === 'gtm.js');
    assert.ok(receiptPosition >= 0 && receiptPosition < containerPosition);
    passed++; await context.close();
  }
  // Empty and merely reopened questions never count as completed answers.
  {
    const { context, page } = await scenario();
    await page.evaluate(() => { abrirQuiz(); fecharQuiz(); abrirQuiz(); });
    assert.equal(await page.locator('#btn-av-1').isDisabled(), true);
    assert.equal((await logs(page)).dl.filter(row => row.payload.event === 'quiz_step_answer').length, 0);
    passed++; await context.close();
  }
  // Existing failure handling still reaches the original destination after both mocked attempts.
  {
    const { context, page, posts } = await scenario('/', { failServices: true });
    await contacts(page); await page.locator('#qs-5 .opcao-btn').nth(1).click(); await page.locator('#btn-av-5').click();
    await page.waitForURL(ORIGIN + '/obrigado');
    await page.waitForFunction(() => window.dataLayer.push.toString().includes('process'));
    assert.equal(posts.length, 2);
    assert.equal((await logs(page)).ga4.filter(row => row.event === 'generate_lead').length, 1);
    passed++; await context.close();
  }
  const artifact = process.env.TRACKING_EVENTS || '/tmp/lucri-lp-tracking-events.json';
  await writeFile(artifact, JSON.stringify(collected, null, 2));
  console.log(`${passed} cenários de navegador passaram; ${collected.length} eventos GA4 simulados em ${artifact}. Nenhum serviço real foi acessado.`);
} finally {
  await browser.close();
}
