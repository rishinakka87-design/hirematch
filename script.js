const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
if (localHost && window.location.port && window.location.port !== '8000') {
  window.location.replace('http://127.0.0.1:8000/');
}

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
const money = (n, c) => {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(n);
  } catch (_) {
    return c + ' ' + n;
  }
};

let isPro = false;

async function readJson(response) {
  const text = await response.text();
  if (!text) throw new Error('The server returned an empty response. Please try again.');
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error('The server returned an unreadable response. Please try again.');
  }
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  $('themeIcon').textContent = theme === 'dark' ? '☀' : '☾';
  $('authThemeIcon').textContent = theme === 'dark' ? '☀' : '☾';
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#0d1020' : '#f7f8fc';
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  localStorage.setItem('theme', next);
  return next;
}

function showView(signedIn, user) {
  $('authView').hidden = signedIn;
  $('appView').hidden = !signedIn;
  document.title = signedIn ? 'HireMatch – Career analysis' : 'HireMatch – Sign in';
  if (signedIn) {
    const firstName = user && user.name ? user.name.split(' ')[0] : 'there';
    $('userGreeting').textContent = 'Hi, ' + firstName;
  }
}

async function loadStatus() {
  try {
    const response = await fetch('/api/status');
    const status = await readJson(response);
    isPro = !!status.pro;
    showView(!!status.signedIn, status.user);
    $('demoNote').textContent = status.demo ? 'Demo mode: no real payment is taken. Add Stripe keys in .env to charge for real.' : '';
  } catch (_) {
    showView(false, null);
  }
  applyTheme(localStorage.getItem('theme') === 'dark' ? 'dark' : 'light');
}

$('authThemeBtn').addEventListener('click', toggleTheme);
$('themeBtn').addEventListener('click', () => {
  if (!isPro) {
    $('subErr').textContent = '';
    $('modal').hidden = false;
    return;
  }
  toggleTheme();
});
$('closeModal').addEventListener('click', () => { $('modal').hidden = true; });
$('modal').addEventListener('click', event => { if (event.target === $('modal')) $('modal').hidden = true; });
$('subBtn').addEventListener('click', async () => {
  const button = $('subBtn');
  button.disabled = true;
  button.textContent = 'Please wait…';
  $('subErr').textContent = '';
  try {
    const response = await fetch('/api/subscribe', { method: 'POST' });
    const data = await readJson(response);
    if (data.url) {
      location.href = data.url;
      return;
    }
    await loadStatus();
    $('modal').hidden = true;
  } catch (_) {
    $('subErr').textContent = 'Could not start the subscription. Try again.';
  } finally {
    button.disabled = false;
    button.textContent = 'Subscribe';
  }
});

$('signinForm').addEventListener('submit', async event => {
  event.preventDefault();
  const email = $('signinEmail').value.trim();
  const name = $('signinName').value.trim();
  $('signinErr').textContent = '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    $('signinErr').textContent = 'Enter a valid email address.';
    $('signinEmail').focus();
    return;
  }
  const button = $('signinBtn');
  button.disabled = true;
  button.textContent = 'Signing you in…';
  try {
    const response = await fetch('/api/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email })
    });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || 'Sign-in failed.');
    showView(true, data.user);
  } catch (error) {
    $('signinErr').textContent = error.message || 'Sign-in failed. Please try again.';
  } finally {
    button.disabled = false;
    button.innerHTML = 'Continue to HireMatch <span aria-hidden="true">→</span>';
  }
});

$('signoutBtn').addEventListener('click', async () => {
  try { await fetch('/api/signout', { method: 'POST' }); } catch (_) {}
  showView(false, null);
  $('signinName').value = '';
  $('signinEmail').value = '';
});

$('go').addEventListener('click', async () => {
  const resume = $('resume').value.trim();
  $('err').textContent = '';
  if (resume.length < 80) {
    $('err').textContent = 'Please paste a bit more of your resume (at least a few lines).';
    return;
  }
  const button = $('go');
  button.disabled = true;
  button.textContent = 'Analyzing…';
  try {
    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resume,
        projects: $('projects').value,
        location: $('country').value,
        currency: $('cur').value,
        goal: $('goal').value
      })
    });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || 'Request failed');
    render(data);
  } catch (error) {
    $('err').textContent = error.message || 'Something went wrong. Please try again.';
  } finally {
    button.disabled = false;
    button.innerHTML = 'Analyze my profile <span aria-hidden="true">→</span>';
  }
});

function render(data) {
  const currency = data.currency || 'USD';
  $('sal').textContent = money(data.salary_min, currency) + ' – ' + money(data.salary_max, currency);
  $('salnote').textContent = data.salary_note || '';
  $('lvl').textContent = 'Level: ' + (data.level || '');
  const skills = $('skills');
  skills.replaceChildren();
  (data.summary_skills || []).forEach(skill => skills.appendChild(el('span', 'chip', skill)));
  const jobs = $('jobs');
  jobs.replaceChildren();
  (data.jobs || []).forEach(job => {
    const card = el('div', 'card job');
    const heading = el('h3', null, job.title);
    heading.prepend(el('span', 'fit', (job.fit || 0) + '% fit'));
    card.appendChild(heading);
    const companies = el('div', 'chips');
    (job.companies || []).forEach(company => companies.appendChild(el('span', 'chip', company)));
    card.appendChild(companies);
    card.appendChild(el('p', null, job.why || ''));
    jobs.appendChild(card);
  });
  [['str', data.strengths], ['gap', data.gaps]].forEach(([id, items]) => {
    const list = $(id);
    list.replaceChildren();
    (items || []).forEach(item => list.appendChild(el('li', null, item)));
  });
  $('out').style.display = 'block';
  $('out').scrollIntoView({ behavior: 'smooth' });
}

loadStatus();
