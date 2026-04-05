import React, { useState, useEffect } from 'react';
import { getSettings } from '../shared/storage.js';
import { STORAGE_KEYS, LOCAL_KEYS } from '../shared/constants.js';
import './popup.css';

export default function Popup() {
  const [settings, setSettings] = useState(null);
  const [stats, setStats] = useState({ blocked: 0, allowed: 0 });

  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    Promise.all([
      getSettings(),
      chrome.storage.local.get([LOCAL_KEYS.STATS_PREFIX + today]),
    ]).then(([s, stored]) => {
      setSettings(s);
      setStats(stored[LOCAL_KEYS.STATS_PREFIX + today] || { blocked: 0, allowed: 0 });
    });
  }, []);

  if (!settings) return null;

  const enabled    = settings[STORAGE_KEYS.EXTENSION_ENABLED];
  const blocklist  = settings[STORAGE_KEYS.BLOCKLIST] || [];
  const topics     = settings[STORAGE_KEYS.ALLOWED_TOPICS] || [];
  const mode       = settings[STORAGE_KEYS.BLOCKING_MODE] === 'strict' ? 'Strict' : 'AI check';
  const hasKey     = !!settings[STORAGE_KEYS.CLAUDE_API_KEY];
  const topicLabel = topics.length > 0
    ? topics.slice(0, 3).join(', ') + (topics.length > 3 ? ` +${topics.length - 3}` : '')
    : 'None configured';

  const openSettings = () => { chrome.runtime.openOptionsPage(); window.close(); };

  return (
    <div className="popup">
      <div className="popup-header">
        <h1>Smart Blocker</h1>
        <span className={`badge ${enabled ? 'on' : 'off'}`}>{enabled ? 'ON' : 'OFF'}</span>
      </div>

      {!hasKey && (
        <div className="no-key-warning">No API key — visits will be blocked by default.</div>
      )}

      <div className="stats">
        <div className="stat">
          <div className="stat-num">{stats.blocked}</div>
          <div className="stat-label">Blocked today</div>
        </div>
        <div className="stat">
          <div className="stat-num">{stats.allowed}</div>
          <div className="stat-label">Allowed today</div>
        </div>
        <div className="stat">
          <div className="stat-num">{blocklist.length}</div>
          <div className="stat-label">Sites on list</div>
        </div>
      </div>

      <div className="info-row">Mode: <span>{mode}</span></div>
      <div className="info-row">Topics: <span>{topicLabel}</span></div>

      <button className="btn accent" onClick={openSettings}>
        Settings (requires challenge)
      </button>
    </div>
  );
}
