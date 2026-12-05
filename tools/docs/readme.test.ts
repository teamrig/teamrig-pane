import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { drawPictures, IMAGES_DIR } from './images.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const readme = readFileSync(`${ROOT}README.md`, 'utf8');
const ci = readFileSync(`${ROOT}.github/workflows/ci.yml`, 'utf8');
const pluginReadme = readFileSync(`${ROOT}plugins/teamrig-ui/README.md`, 'utf8');
const TEAMRIG = 'https://github.com/GeneralA6/teamrig';

/** Every Markdown link and image target in the README, without its `#anchor`. */
const targets = [...readme.matchAll(/\]\(([^)\s]+)\)/g)].map(([, target = '']) => target.split('#')[0] ?? '');

describe('README', () => {
  it('opens with the name and the line that says what the pane is for', () => {
    assert.match(readme, /^# teamrig-ui\n\n\*\*Your tasks, beside the conversation\.\*\*\n/);
  });

  it('shows every picture with a text alternative a screen reader can stand on', () => {
    for (const picture of drawPictures()) {
      const [, alt = ''] = readme.match(new RegExp(`!\\[([^\\]]*)\\]\\(${IMAGES_DIR}/${picture.file.replace('.', '\\.')}\\)`)) ?? [];
      assert.ok(alt.length > 40, `${picture.file}: ${alt}`);
      assert.doesNotMatch(alt, /^(hero|image|screenshot|features)\b/i);
    }
  });

  it('names only the major needs: the Claude Code version CI installs, its fullscreen layout, and teamrig', () => {
    const [, needs = ''] = readme.match(/\n### Requirements\n([\s\S]*?)\n## /) ?? [];
    const [, tested = ''] = ci.match(/@anthropic-ai\/claude-code@(\d+\.\d+\.\d+)/) ?? [];
    assert.notEqual(tested, '');
    assert.match(needs, new RegExp(`^Claude Code ${tested.replaceAll('.', '\\.')} or later in its fullscreen layout \\(\`"tui": "fullscreen"\`[^)]*\\), and teamrig\\.`, 'm'));
    assert.match(needs, /the pane says so and how\s+to fix it\./);
    assert.ok(needs.trim().split('\n').length <= 3, `Requirements is ${needs.trim().split('\n').length} lines; keep it to the major needs`);
  });

  it("points AI assistants at the pane's own llms.txt", () => {
    assert.match(readme, /Using an AI assistant\? Point it at \[llms\.txt\]\(llms\.txt\)/);
    assert.ok(existsSync(`${ROOT}llms.txt`));
  });

  it('says it is part of teamrig, and links teamrig', () => {
    assert.match(readme, new RegExp(`Part of \\[teamrig\\]\\(${TEAMRIG}\\)`));
  });

  it('names the command that opens the pane, and only that one', () => {
    assert.match(readme, /run `\/teamrig-ui`/);
    assert.doesNotMatch(readme, /\/tasklist/);
  });

  // A skill of teamrig's (`/teamrig:team-setup`) is its own command, never mistaken for the pane's.
  it("never gives /teamrig, the teamrig plugin's own command, as the pane's, here or in the plugin README", () => {
    for (const text of [readme, pluginReadme]) {
      assert.doesNotMatch(text, /`\/teamrig(?![\w:-])/);
      assert.doesNotMatch(text, /command:teamrig(?![\w-])/);
    }
  });

  it('links the plugin README, CONTRIBUTING, the licence, its NOTICE and the name policy, and every local link resolves', () => {
    for (const path of ['plugins/teamrig-ui/README.md', 'CONTRIBUTING.md', 'LICENSE', 'NOTICE', 'TRADEMARKS.md']) assert.ok(targets.includes(path), path);
    for (const target of targets.filter((path) => !/^https?:/.test(path))) assert.ok(existsSync(`${ROOT}${target}`), target);
  });

  // The licence grants no right to the name (its section 6): the NOTICE says so, and the pane's name follows teamrig's
  // policy, which covers the names built on teamrig.
  it("has a NOTICE naming teamrig-ui, and a name policy pointing to teamrig's", () => {
    const notice = readFileSync(`${ROOT}NOTICE`, 'utf8');
    assert.match(notice, /^teamrig-ui\nCopyright \d{4} /);
    assert.match(notice, /Apache License, Version 2\.0 \(see LICENSE\)/);
    assert.match(notice, /see TRADEMARKS\.md/);
    const policy = readFileSync(`${ROOT}TRADEMARKS.md`, 'utf8');
    assert.ok(policy.includes(`(${TEAMRIG}/blob/main/TRADEMARKS.md)`), "TRADEMARKS.md links teamrig's name policy");
    assert.match(policy, /\[NOTICE\]\(NOTICE\)/);
  });

  it('tells how to update: refresh the marketplace, update the plugin, then reload or restart', () => {
    const [, update = ''] = readme.match(/\n## Update\n([\s\S]*?)\n## /) ?? [];
    assert.match(update, /```sh\nclaude plugin marketplace update teamrig-pane\nclaude plugin update teamrig-ui@teamrig-pane\n```/);
    assert.match(update, /`\/reload-plugins`[^.]*, or restart it/);
    assert.match(update, /auto-update/);
  });

  it('draws no pictographs (emoji)', () => {
    assert.doesNotMatch(readme, /\p{Extended_Pictographic}/u);
  });
});
