import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadLocaleMessages } from '../../../src/lib/i18n.js';
import { I18nProvider, initialAppLocale, useI18n } from '../../../src/components/I18nProvider.jsx';
import StudyCompanion from '../../../src/workspace/assistance/StudyCompanion.jsx';
import { AddMenu } from '../../../src/pages/focus-workspace/menus.jsx';
import '../../../src/styles.css';
import '../../../src/pages/catalog-focus-workspace.css';
import '../../../src/pages/focus-workspace-menu-refresh.css';

const toolbarCompanion = new URLSearchParams(window.location.search).has('toolbar');

function Fixture() {
  const { t } = useI18n();
  const [surface, setSurface] = useState(null);
  const [activePage, setActivePage] = useState(1);
  const addMenu = (
    <div className="workspace-v2" style={{ minHeight: '100dvh' }}>
      <button type="button" data-workspace-surface="add" aria-label={t('focus.add')}
        onClick={() => setSurface('add')}>+</button>
      <AddMenu companionUserId="test-student" companionAvailable
        closeSurfaceAndRestoreFocus={() => setSurface(null)}
        popover={(name) => ({ shown: surface === name, props: {} })}
        workspaceReady={true} page={1} sheet={{ pdfUrl: '/fixture.pdf' }}
        studyMode="normal" setOpenSurface={setSurface} t={t} />
    </div>
  );
  return <>
    {toolbarCompanion && addMenu}
    <button type="button" onClick={() => setActivePage(2)}>Page 2</button>
    <StudyCompanion userId="test-student" documentId="test-document"
      versionId="test-version" fileId="test-file" page={activePage}
      active={!surface} phoneAddFromToolbar={toolbarCompanion} />
  </>;
}

// Match the production bootstrap: load the selected locale before rendering.
loadLocaleMessages(initialAppLocale()).catch(() => undefined).then(() => {
  createRoot(document.getElementById('root')).render(<I18nProvider><Fixture /></I18nProvider>);
});
