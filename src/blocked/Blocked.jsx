import React, { useState, useEffect, useCallback } from 'react';
import { getPendingCheck } from '../shared/storage.js';
import { extractRootDomain } from '../shared/domain-utils.js';
import './blocked.css';

function goBack() {
  if (history.length > 1) history.back();
  else chrome.tabs.getCurrent(tab => chrome.tabs.update(tab.id, { url: 'chrome://newtab' }));
}

export default function Blocked() {
  const [state, setState] = useState({ kind: 'loading', domain: '' });

  const run = useCallback(async (signal) => {
    setState({ kind: 'loading', domain: '' });

    const tab = await new Promise(resolve => chrome.tabs.getCurrent(resolve));
    const tabId = parseInt(new URLSearchParams(window.location.search).get('tabId') || tab?.id, 10);
    const pending = await getPendingCheck(tabId);
    const url = pending?.originalUrl;

    if (signal.aborted) return;

    if (!url) {
      setState({ kind: 'no-details' });
      return;
    }

    const domain = extractRootDomain(url) || url;
    setState(s => ({ ...s, domain }));
    if (signal.aborted) return;

    if (pending?.status === 'exact') {
      setState({ kind: 'exact', domain });
      return;
    }

    if (pending?.status === 'strict') {
      setState({ kind: 'strict', domain });
      return;
    }

    if (pending?.status === 'no-key') {
      setState({ kind: 'no-key', domain });
      return;
    }

    if (pending?.status === 'error') {
      setState({ kind: 'error', domain, reason: pending.reason || 'Unexpected error during check. Blocked by default.', pageTitle: pending?.pageTitle || null });
      return;
    }

    setState({
      kind: 'blocked',
      domain,
      reason: pending?.reason || 'This content does not match your allowed topics.',
      matchedTopic: pending?.matchedTopic || null,
      pageTitle: pending?.pageTitle || null,
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    run(controller.signal);
    return () => controller.abort();
  }, [run]);

  const openSettings = e => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

  const { kind, domain, reason, matchedTopic, pageTitle } = state;

  if (kind === 'loading') return (
    <div className="container">
      <div className="state-view">
        <div className="spinner" />
        <h2>Checking relevance…</h2>
        {domain && <p className="subtitle">{domain}</p>}
      </div>
    </div>
  );

  if (kind === 'blocked') return (
    <div className="container">
      <div className="state-view">
        <div className="icon blocked-icon">■</div>
        <h2>{domain} is blocked</h2>
        {pageTitle && <p className="page-title">{pageTitle}</p>}
        <p className="subtitle">{reason}</p>
        {matchedTopic && <p className="matched-topic">Closest match: "{matchedTopic}"</p>}
        <div className="actions">
          <button className="btn secondary" onClick={goBack}>Go back</button>
        </div>
      </div>
      <footer><a href="#" onClick={openSettings}>Settings</a></footer>
    </div>
  );

  if (kind === 'error') return (
    <div className="container">
      <div className="state-view">
        <div className="icon error-icon">⚠</div>
        <h2>Check failed</h2>
        {pageTitle && <p className="page-title">{pageTitle}</p>}
        <p className="subtitle">{reason}</p>
        <div className="actions">
          <button className="btn secondary" onClick={goBack}>Go back</button>
          <button className="btn ghost" onClick={() => chrome.runtime.openOptionsPage()}>Settings</button>
        </div>
      </div>
    </div>
  );

  if (kind === 'no-key') return (
    <div className="container">
      <div className="state-view">
        <div className="icon error-icon">⚠</div>
        <h2>API key not configured</h2>
        <p className="subtitle">Add your Claude API key in settings to enable topic-based filtering.</p>
        <div className="actions">
          <button className="btn primary" onClick={() => chrome.runtime.openOptionsPage()}>Open settings</button>
          <button className="btn secondary" onClick={goBack}>Go back</button>
        </div>
      </div>
    </div>
  );

  if (kind === 'exact') return (
    <div className="container">
      <div className="state-view">
        <div className="icon blocked-icon">■</div>
        <h2>{domain} is blocked</h2>
        <p className="subtitle">This URL is on your exact block list.</p>
        <div className="actions">
          <button className="btn secondary" onClick={goBack}>Go back</button>
          <button className="btn ghost" onClick={() => chrome.runtime.openOptionsPage()}>Settings</button>
        </div>
      </div>
    </div>
  );

  if (kind === 'strict') return (
    <div className="container">
      <div className="state-view">
        <div className="icon blocked-icon">■</div>
        <h2>{domain} is blocked</h2>
        <p className="subtitle">Strict mode is enabled — no AI checks.</p>
        <div className="actions">
          <button className="btn secondary" onClick={goBack}>Go back</button>
          <button className="btn ghost" onClick={() => chrome.runtime.openOptionsPage()}>Settings</button>
        </div>
      </div>
    </div>
  );

  if (kind === 'no-details') return (
    <div className="container">
      <div className="state-view">
        <div className="icon blocked-icon">■</div>
        <h2>Site blocked</h2>
        <p className="subtitle">Navigate to a blocked site to see why it was blocked.</p>
        <div className="actions">
          <button className="btn secondary" onClick={goBack}>Go back</button>
        </div>
      </div>
      <footer><a href="#" onClick={openSettings}>Settings</a></footer>
    </div>
  );

  return null;
}
