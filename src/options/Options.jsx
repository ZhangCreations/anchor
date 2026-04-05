import React, { useState, useEffect } from 'react';
import { getSettings, saveSettings, getSessionValue, setSessionValue, removeSessionValue } from '../shared/storage.js';
import { STORAGE_KEYS, SESSION_KEYS, OPTIONS_UNLOCK_TTL_MS, DEFAULTS, ANTHROPIC_API_URL, ANTHROPIC_VERSION, MIN_CHALLENGE_PHRASE_LENGTH, CHALLENGE_DURATION_MIN, CHALLENGE_DURATION_MAX } from '../shared/constants.js';
import './options.css';

// ── Random phrase generation ──────────────────────────────────────────────────

const WORDS = {
  adj: ['ancient','bright','calm','careful','cheerful','clever','colorful','curious','distant','elegant','gentle','graceful','humble','joyful','kind','lively','loyal','peaceful','patient','quiet','radiant','serene','silent','simple','sincere','steady','swift','thoughtful','vibrant','warm','wide','wise','wooden','silver','golden','hollow','narrow','shallow','crisp','misty','amber','azure','velvet'],
  noun: ['apple','bridge','candle','cloud','compass','dolphin','eagle','forest','garden','harbor','island','lantern','lighthouse','meadow','mountain','ocean','orchard','pebble','penguin','pine','river','rabbit','sparrow','stone','stream','sunflower','thunder','tower','turtle','valley','village','walnut','waterfall','willow','window','breeze','cabin','canopy','canyon','cedar','cliff','cobblestone','coral','crater','dusk','fern','fjord','glacier','grain','hammock'],
  verb: ['admires','approaches','carries','climbs','creates','discovers','explores','follows','gathers','guides','holds','imagines','learns','listens','notices','overlooks','paints','rests','reflects','remembers','studies','travels','understands','watches','wanders','welcomes','wonders','drifts','glows','hums','leans','shines','sways','whispers'],
  prep: ['above','across','along','among','around','beside','beneath','beyond','between','near','through','toward','under','within'],
};

const pick = arr => arr[Math.floor(Math.random() * arr.length)];

const TEMPLATES = [
  () => `The ${pick(WORDS.adj)} ${pick(WORDS.noun)} ${pick(WORDS.verb)} ${pick(WORDS.prep)} the ${pick(WORDS.adj)} ${pick(WORDS.noun)} while the ${pick(WORDS.adj)} ${pick(WORDS.noun)} ${pick(WORDS.verb)} ${pick(WORDS.prep)} the ${pick(WORDS.adj)} ${pick(WORDS.noun)}.`,
  () => `A ${pick(WORDS.adj)} ${pick(WORDS.noun)} ${pick(WORDS.verb)} ${pick(WORDS.prep)} a ${pick(WORDS.adj)} ${pick(WORDS.noun)}, and a ${pick(WORDS.adj)} ${pick(WORDS.noun)} ${pick(WORDS.verb)} ${pick(WORDS.prep)} the ${pick(WORDS.adj)} ${pick(WORDS.noun)}.`,
  () => `The ${pick(WORDS.noun)} ${pick(WORDS.verb)} ${pick(WORDS.prep)} the ${pick(WORDS.adj)} ${pick(WORDS.noun)}, and the ${pick(WORDS.adj)} ${pick(WORDS.noun)} ${pick(WORDS.verb)} ${pick(WORDS.prep)} the ${pick(WORDS.adj)} ${pick(WORDS.noun)}.`,
  () => { const w = pick(WORDS.adj); return `${w[0].toUpperCase()}${w.slice(1)} ${pick(WORDS.noun)} and ${pick(WORDS.adj)} ${pick(WORDS.noun)} ${pick(WORDS.verb)} ${pick(WORDS.prep)} the ${pick(WORDS.adj)} ${pick(WORDS.noun)} while a ${pick(WORDS.adj)} ${pick(WORDS.noun)} ${pick(WORDS.verb)}.`; },
];

function generatePhrase() {
  let p = '';
  while (p.length < MIN_CHALLENGE_PHRASE_LENGTH) p = pick(TEMPLATES)();
  return p;
}

// ── PhraseHighlight ───────────────────────────────────────────────────────────

function PhraseHighlight({ typed, phrase }) {
  return (
    <div className="phrase-display">
      {[...phrase].map((char, i) => {
        let cls = 'char-pending';
        if (i < typed.length) cls = typed[i] === char ? 'char-correct' : 'char-wrong';
        return <span key={i} className={cls}>{char}</span>;
      })}
    </div>
  );
}

// ── ChallengeGate ─────────────────────────────────────────────────────────────
// Mounts fresh every time the user is locked out — useState initializer
// runs once on mount, generating a new phrase each time.

function ChallengeGate({ onUnlock, duration }) {
  const [phrase] = useState(() => generatePhrase());
  const [typed, setTyped] = useState('');
  const [step, setStep] = useState('phrase'); // 'phrase' | 'timer'
  const [remaining, setRemaining] = useState(duration);

  const matched = typed === phrase;

  // Start countdown when step switches to 'timer'
  useEffect(() => {
    if (step !== 'timer') return;
    setRemaining(duration);
    const tick = setInterval(() => {
      setRemaining(r => {
        if (r <= 1) { clearInterval(tick); onUnlock(); return 0; }
        return r - 1;
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [step, duration, onUnlock]);

  const pct = Math.max(0, (remaining / duration) * 100);

  const statusMsg = typed.length === 0 ? ''
    : matched ? 'Phrase matched. Click Continue.'
    : phrase.length - typed.length > 0
      ? `${phrase.length - typed.length} character${phrase.length - typed.length !== 1 ? 's' : ''} remaining`
      : 'Does not match — check for extra characters or typos.';

  return (
    <div className="challenge-gate">
      <div className="gate-inner">
        <h1>Smart Blocker Settings</h1>
        <p className="gate-subtitle">To modify settings, complete the challenge below.</p>

        {step === 'phrase' ? (
          <div className="step">
            <span className="step-label">Step 1 of 2 — Type the phrase exactly:</span>
            <PhraseHighlight typed={typed} phrase={phrase} />
            <textarea
              className="phrase-textarea"
              rows={4}
              value={typed}
              onChange={e => setTyped(e.target.value)}
              onPaste={e => e.preventDefault()}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              autoComplete="off"
              placeholder="Type the phrase above exactly…"
            />
            <p className="phrase-status" style={{ color: matched ? '#22c55e' : undefined }}>
              {statusMsg}
            </p>
            <button className="btn primary" disabled={!matched} onClick={() => setStep('timer')}>
              Continue
            </button>
          </div>
        ) : (
          <div className="step">
            <span className="step-label">Step 2 of 2 — Wait it out:</span>
            <div className="timer-display">
              <span>{remaining}</span>
              <span className="timer-unit">seconds</span>
            </div>
            <div className="progress-bar-wrap">
              <div className="progress-bar" style={{ width: `${pct}%` }} />
            </div>
            <p className="timer-msg">Take a breath. Is this really necessary?</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ── SettingsPage ──────────────────────────────────────────────────────────────

function SettingsPage({ onLock }) {
  const [form, setForm] = useState(null);
  const [saveStatus, setSaveStatus] = useState(null); // { msg, ok }
  const [apiStatus, setApiStatus] = useState(null);   // { msg, ok }
  const [apiTesting, setApiTesting] = useState(false);
  const [lockStatus, setLockStatus] = useState('');

  // Load settings on mount
  useEffect(() => {
    getSettings().then(s => setForm({
      extensionEnabled: s[STORAGE_KEYS.EXTENSION_ENABLED],
      blockSubdomains:  s[STORAGE_KEYS.BLOCK_SUBDOMAINS],
      blockingMode:     s[STORAGE_KEYS.BLOCKING_MODE],
      blocklist:        (s[STORAGE_KEYS.BLOCKLIST] || []).join('\n'),
      allowedTopics:    (s[STORAGE_KEYS.ALLOWED_TOPICS] || []).join('\n'),
      claudeApiKey:     s[STORAGE_KEYS.CLAUDE_API_KEY] || '',
      claudeModel:      s[STORAGE_KEYS.CLAUDE_MODEL] || DEFAULTS.claudeModel,
      challengeDuration: s[STORAGE_KEYS.CHALLENGE_DURATION] || DEFAULTS.challengeDuration,
    }));
  }, []);

  // Auto-lock watcher
  useEffect(() => {
    const update = async () => {
      const ts = await getSessionValue(SESSION_KEYS.OPTIONS_UNLOCKED_AT);
      if (!ts) { onLock(); return; }
      const mins = Math.max(0, Math.round((OPTIONS_UNLOCK_TTL_MS - (Date.now() - ts)) / 60000));
      setLockStatus(`Unlocked — auto-locks in ~${mins} min`);
    };
    update();
    const id = setInterval(update, 30000);
    return () => clearInterval(id);
  }, [onLock]);

  // Generic field updaters
  const set    = key => e => setForm(f => ({ ...f, [key]: e.target.value }));
  const toggle = key => e => setForm(f => ({ ...f, [key]: e.target.checked }));

  const parseLines = t => t.split('\n').map(l => l.trim()).filter(Boolean);
  const blocklistCount = form ? parseLines(form.blocklist).length : 0;

  const flash = (msg, ok) => {
    setSaveStatus({ msg, ok });
    setTimeout(() => setSaveStatus(null), 3000);
  };

  const handleSave = async () => {
    const duration = parseInt(form.challengeDuration, 10);
    if (isNaN(duration) || duration < CHALLENGE_DURATION_MIN || duration > CHALLENGE_DURATION_MAX) {
      return flash(`Wait time must be ${CHALLENGE_DURATION_MIN}–${CHALLENGE_DURATION_MAX} seconds.`, false);
    }

    await saveSettings({
      [STORAGE_KEYS.EXTENSION_ENABLED]: form.extensionEnabled,
      [STORAGE_KEYS.BLOCK_SUBDOMAINS]:  form.blockSubdomains,
      [STORAGE_KEYS.BLOCKING_MODE]:     form.blockingMode,
      [STORAGE_KEYS.BLOCKLIST]:         parseLines(form.blocklist),
      [STORAGE_KEYS.ALLOWED_TOPICS]:    parseLines(form.allowedTopics),
      [STORAGE_KEYS.CLAUDE_API_KEY]:    form.claudeApiKey.trim(),
      [STORAGE_KEYS.CLAUDE_MODEL]:      form.claudeModel,
      [STORAGE_KEYS.CHALLENGE_DURATION]: duration,
    });
    flash('Settings saved.', true);
  };

  const handleTestApi = async () => {
    if (!form.claudeApiKey) return setApiStatus({ msg: 'No API key entered.', ok: false });
    setApiTesting(true);
    setApiStatus({ msg: 'Testing…', ok: null });
    try {
      const resp = await fetch(ANTHROPIC_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': form.claudeApiKey,
          'anthropic-version': ANTHROPIC_VERSION,
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: form.claudeModel,
          max_tokens: 10,
          messages: [{ role: 'user', content: 'Say ok' }],
        }),
      });
      if (resp.ok) {
        setApiStatus({ msg: 'API key is valid.', ok: true });
      } else {
        const data = await resp.json().catch(() => ({}));
        setApiStatus({ msg: `Error: ${data?.error?.message || resp.statusText}`, ok: false });
      }
    } catch {
      setApiStatus({ msg: 'Network error.', ok: false });
    } finally {
      setApiTesting(false);
    }
  };

  if (!form) return <div className="loading">Loading…</div>;

  return (
    <div className="settings-page">
      <header>
        <h1>Smart Blocker Settings</h1>
        <div className="header-right">
          <span className="lock-status">{lockStatus}</span>
          <button className="btn ghost small" onClick={onLock}>Lock settings</button>
        </div>
      </header>

      <main>
        <section>
          <h2>Extension</h2>
          <label className="toggle-row">
            <span>Enable Smart Blocker</span>
            <label className="toggle">
              <input type="checkbox" checked={form.extensionEnabled} onChange={toggle('extensionEnabled')} />
              <span className="slider" />
            </label>
          </label>
          <label className="toggle-row">
            <span>Block subdomains (e.g. m.youtube.com)</span>
            <label className="toggle">
              <input type="checkbox" checked={form.blockSubdomains} onChange={toggle('blockSubdomains')} />
              <span className="slider" />
            </label>
          </label>
          <div className="field-row">
            <label>Blocking mode</label>
            <select value={form.blockingMode} onChange={set('blockingMode')}>
              <option value="llm_check">AI topic check (recommended)</option>
              <option value="strict">Strict (always block, no AI check)</option>
            </select>
          </div>
        </section>

        <section>
          <h2>Blocked Sites</h2>
          <p className="section-desc">One entry per line. Use a domain (e.g. <code>youtube.com</code>) to block all pages, or a full URL (e.g. <code>https://reddit.com/r/all</code>) to block that exact page immediately without an AI check.</p>
          <textarea rows={8} value={form.blocklist} onChange={set('blocklist')}
            placeholder={'youtube.com\nfacebook.com\nhttps://reddit.com/r/all'} />
          <p className="field-hint">{blocklistCount} entr{blocklistCount !== 1 ? 'ies' : 'y'} in blocklist</p>
        </section>

        <section>
          <h2>Allowed Topics</h2>
          <p className="section-desc">Pages matching these topics bypass the block. One per line.</p>
          <textarea rows={6} value={form.allowedTopics} onChange={set('allowedTopics')}
            placeholder={'coding\nprogramming tutorials\nsystem design'} />
          <p className="field-hint">Be specific — "coding" works better than "work".</p>
        </section>

        <section>
          <h2>Claude API</h2>
          <p className="section-desc">Your key is stored locally and only sent to api.anthropic.com.</p>
          <div className="field-row">
            <label>API Key</label>
            <input type="password" value={form.claudeApiKey} onChange={set('claudeApiKey')}
              placeholder="sk-ant-…" autoComplete="off" />
          </div>
          <div className="field-row">
            <label>Model</label>
            <select value={form.claudeModel} onChange={set('claudeModel')}>
              <option value="claude-haiku-4-5-20251001">Claude Haiku 4.5 (fast, recommended)</option>
              <option value="claude-sonnet-4-6">Claude Sonnet 4.6 (more accurate, slower)</option>
            </select>
          </div>
          <div className="inline-row">
            <button className="btn secondary small" disabled={apiTesting} onClick={handleTestApi}>
              Test API key
            </button>
            {apiStatus && (
              <span className={apiStatus.ok === true ? 'api-ok' : apiStatus.ok === false ? 'api-err' : 'api-muted'}>
                {apiStatus.msg}
              </span>
            )}
          </div>
        </section>

        <section>
          <h2>Challenge Settings</h2>
          <p className="section-desc">Friction required to access these settings. The phrase is randomly generated each time.</p>
          <div className="field-row">
            <label>Wait time (seconds)</label>
            <input type="number" min={CHALLENGE_DURATION_MIN} max={CHALLENGE_DURATION_MAX} step={5}
              value={form.challengeDuration} onChange={set('challengeDuration')} />
            <p className="field-hint">{CHALLENGE_DURATION_MIN}–{CHALLENGE_DURATION_MAX} seconds</p>
          </div>
        </section>

        <div className="save-row">
          <button className="btn primary" onClick={handleSave}>Save settings</button>
          {saveStatus && (
            <span className={`save-status ${saveStatus.ok ? 'ok' : 'err'}`}>{saveStatus.msg}</span>
          )}
        </div>
      </main>
    </div>
  );
}

// ── Root ──────────────────────────────────────────────────────────────────────

export default function Options() {
  const [view, setView] = useState('loading'); // 'loading' | 'challenge' | 'settings'
  const [duration, setDuration] = useState(DEFAULTS.challengeDuration);

  useEffect(() => {
    Promise.all([
      getSessionValue(SESSION_KEYS.OPTIONS_UNLOCKED_AT),
      getSettings(),
    ]).then(([ts, s]) => {
      setDuration(s[STORAGE_KEYS.CHALLENGE_DURATION] || DEFAULTS.challengeDuration);
      const unlocked = ts && (Date.now() - ts < OPTIONS_UNLOCK_TTL_MS);
      setView(unlocked ? 'settings' : 'challenge');
    });
  }, []);

  const handleUnlock = async () => {
    await setSessionValue(SESSION_KEYS.OPTIONS_UNLOCKED_AT, Date.now());
    setView('settings');
  };

  // Setting view to 'challenge' unmounts SettingsPage and mounts a fresh
  // ChallengeGate, which generates a new phrase in its useState initializer.
  const handleLock = async () => {
    await removeSessionValue(SESSION_KEYS.OPTIONS_UNLOCKED_AT);
    setView('challenge');
  };

  if (view === 'loading') return null;
  if (view === 'challenge') return <ChallengeGate onUnlock={handleUnlock} duration={duration} />;
  return <SettingsPage onLock={handleLock} />;
}
