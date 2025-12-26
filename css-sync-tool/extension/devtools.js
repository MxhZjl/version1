/**
 * CSS Sync Tool - DevTools Entry
 * Creates a panel in DevTools and monitors CSS changes via polling
 */

const tabId = chrome.devtools.inspectedWindow.tabId;

// Store stylesheet contents for comparison
const stylesheetCache = new Map();
let pollInterval = null;

// Create DevTools panel
chrome.devtools.panels.create(
  'CSS Sync',
  'icons/icon16.png',
  'panel.html',
  (panel) => {
    console.log('[CSS Sync] Panel created');

    panel.onShown.addListener((win) => {
      startMonitoring();
    });

    panel.onHidden.addListener(() => {
      // Keep monitoring even when panel is hidden
    });
  }
);

/**
 * Start monitoring CSS changes
 */
function startMonitoring() {
  if (pollInterval) return;

  console.log('[CSS Sync] Starting CSS monitoring...');

  // Initial scan
  scanStyleSheets();

  // Poll for changes every 500ms
  pollInterval = setInterval(scanStyleSheets, 500);
}

/**
 * Scan all stylesheets and detect changes
 */
function scanStyleSheets() {
  chrome.devtools.inspectedWindow.eval(`
    (function() {
      const results = [];

      try {
        for (let i = 0; i < document.styleSheets.length; i++) {
          const sheet = document.styleSheets[i];

          try {
            const rules = sheet.cssRules || sheet.rules;
            if (!rules) continue;

            // Build CSS text from rules
            let cssText = '';
            for (let j = 0; j < rules.length; j++) {
              cssText += rules[j].cssText + '\\n';
            }

            results.push({
              index: i,
              href: sheet.href,
              title: sheet.title,
              ownerNode: sheet.ownerNode ? sheet.ownerNode.tagName : null,
              isInline: !sheet.href,
              cssText: cssText,
              ruleCount: rules.length
            });
          } catch (e) {
            // CORS error - can't access cross-origin stylesheet
            results.push({
              index: i,
              href: sheet.href,
              error: 'CORS',
              isInline: false
            });
          }
        }
      } catch (e) {
        return { error: e.message };
      }

      return { sheets: results };
    })()
  `, (result, error) => {
    if (error) {
      console.error('[CSS Sync] Eval error:', error);
      return;
    }

    if (result?.error) {
      console.error('[CSS Sync] Script error:', result.error);
      return;
    }

    if (result?.sheets) {
      processStyleSheets(result.sheets);
    }
  });
}

/**
 * Process scanned stylesheets and detect changes
 */
function processStyleSheets(sheets) {
  const resources = [];
  const allChanges = [];

  sheets.forEach((sheet, index) => {
    const id = sheet.href || `inline-${index}`;
    const displayUrl = sheet.href || `<style> #${index}`;

    resources.push({
      url: displayUrl,
      isInline: sheet.isInline,
      ruleCount: sheet.ruleCount || 0,
      error: sheet.error
    });

    // Skip if CORS error
    if (sheet.error) return;

    const cached = stylesheetCache.get(id);

    if (!cached) {
      // First time seeing this stylesheet
      stylesheetCache.set(id, {
        cssText: sheet.cssText,
        href: sheet.href,
        index: index
      });
      console.log('[CSS Sync] Tracking:', id);
    } else if (cached.cssText !== sheet.cssText) {
      // Content changed!
      console.log('[CSS Sync] Change detected in:', id);

      // Use a meaningful URL for the change
      const changeUrl = sheet.href || `inline-style-${index}`;
      const changes = detectChanges(cached.cssText, sheet.cssText, changeUrl);

      if (changes.length > 0) {
        allChanges.push(...changes);

        // Send changes to background for server sync
        chrome.runtime.sendMessage({
          type: 'css-changes',
          url: changeUrl,
          isInline: sheet.isInline,
          changes: changes
        });
      }

      // Update cache
      stylesheetCache.set(id, {
        cssText: sheet.cssText,
        href: sheet.href,
        index: index
      });
    }
  });

  // Update resources in panel
  chrome.runtime.sendMessage({
    type: 'update-resources',
    tabId: tabId,
    resources: resources
  });

  // If changes detected, notify panel
  if (allChanges.length > 0) {
    chrome.runtime.sendMessage({
      type: 'css-changes-detected',
      changes: allChanges
    });
  }
}

/**
 * Detect specific CSS changes between old and new content
 */
function detectChanges(oldCSS, newCSS, url) {
  const changes = [];
  const oldRules = parseCSS(oldCSS);
  const newRules = parseCSS(newCSS);

  // Check for modified or added properties
  newRules.forEach((newProps, selector) => {
    const oldProps = oldRules.get(selector);

    if (!oldProps) {
      // New rule
      newProps.forEach((value, prop) => {
        changes.push({
          type: 'add',
          selector: selector,
          property: prop,
          oldValue: '',
          newValue: value,
          url: url
        });
      });
    } else {
      // Check each property
      newProps.forEach((newValue, prop) => {
        const oldValue = oldProps.get(prop);
        if (oldValue !== newValue) {
          changes.push({
            type: oldValue ? 'modify' : 'add',
            selector: selector,
            property: prop,
            oldValue: oldValue || '',
            newValue: newValue,
            url: url
          });
        }
      });

      // Check for removed properties
      oldProps.forEach((oldValue, prop) => {
        if (!newProps.has(prop)) {
          changes.push({
            type: 'remove',
            selector: selector,
            property: prop,
            oldValue: oldValue,
            newValue: '',
            url: url
          });
        }
      });
    }
  });

  // Check for removed rules
  oldRules.forEach((oldProps, selector) => {
    if (!newRules.has(selector)) {
      oldProps.forEach((value, prop) => {
        changes.push({
          type: 'remove',
          selector: selector,
          property: prop,
          oldValue: value,
          newValue: '',
          url: url
        });
      });
    }
  });

  return changes;
}

/**
 * Parse CSS text into a map of selector -> properties
 */
function parseCSS(cssText) {
  const rules = new Map();

  // Match rule blocks (handle nested braces for @rules)
  const ruleRegex = /([^{}@]+)\{([^{}]*)\}/g;
  let match;

  while ((match = ruleRegex.exec(cssText)) !== null) {
    const selector = match[1].trim();
    const body = match[2];

    // Skip @rules and empty selectors
    if (!selector || selector.startsWith('@')) continue;

    const props = new Map();
    const propRegex = /([\w-]+)\s*:\s*([^;]+);?/g;
    let propMatch;

    while ((propMatch = propRegex.exec(body)) !== null) {
      const prop = propMatch[1].trim();
      const value = propMatch[2].trim();
      props.set(prop, value);
    }

    // Handle comma-separated selectors
    selector.split(',').forEach(sel => {
      const s = sel.trim();
      if (s && props.size > 0) {
        // Merge with existing if selector already exists
        const existing = rules.get(s);
        if (existing) {
          props.forEach((v, k) => existing.set(k, v));
        } else {
          rules.set(s, new Map(props));
        }
      }
    });
  }

  return rules;
}

/**
 * Listen for resource changes (when CSS file is edited in Sources panel)
 */
chrome.devtools.inspectedWindow.onResourceContentCommitted.addListener((resource, content) => {
  if (resource.type === 'stylesheet' || resource.url.endsWith('.css')) {
    console.log('[CSS Sync] Resource committed:', resource.url);

    const cached = stylesheetCache.get(resource.url);
    if (cached && cached.cssText !== content) {
      const changes = detectChanges(cached.cssText, content, resource.url);

      if (changes.length > 0) {
        chrome.runtime.sendMessage({
          type: 'css-changes',
          url: resource.url,
          changes: changes
        });
      }

      stylesheetCache.set(resource.url, {
        cssText: content,
        href: resource.url
      });
    }
  }
});

// Start monitoring immediately
setTimeout(startMonitoring, 100);
