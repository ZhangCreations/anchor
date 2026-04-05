export function summarizeSnapshot(snapshot) {
  return {
    title: snapshot?.title || '',
    headingCount: snapshot?.headings?.length || 0,
    bodyTextLength: snapshot?.bodyText?.length || 0,
    bodyPreview: (snapshot?.bodyText || '').slice(0, 300),
  };
}

export function buildSnapshotSignature(snapshot) {
  const normalize = value => (value || '').replace(/\s+/g, ' ').trim();
  return {
    title: normalize(snapshot?.title || ''),
    headings: (snapshot?.headings || []).map(normalize).slice(0, 3).join(' | '),
    bodyPrefix: normalize((snapshot?.bodyText || '').slice(0, 500)),
  };
}

export function hasMeaningfulContentChange(currentSnapshot, baselineSnapshot) {
  if (!baselineSnapshot) return true;

  const currentSig = buildSnapshotSignature(currentSnapshot);
  const baselineSig = buildSnapshotSignature(baselineSnapshot);

  return currentSig.title !== baselineSig.title
    || currentSig.headings !== baselineSig.headings
    || currentSig.bodyPrefix !== baselineSig.bodyPrefix;
}

export function shouldAcceptTimeoutRescue(snapshot, minimumChars = 200) {
  return !!snapshot && (
    (snapshot.bodyText?.length || 0) >= minimumChars
    || !!snapshot.title
    || !!snapshot.description
  );
}

export function createReviewId() {
  return `review_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
