// Guards the local Acton workspace contract documented in
// `docs/ACTON_DEV_WORKSPACE.md` (T-38):
//
//   1. machine-local Acton state (`.studio/`, localnet state, wallet files,
//      library overlays) must never be committable, while the Tolk sources and
//      `tolk/Acton.toml` must stay trackable;
//   2. `.env.example` must say which variables are legacy-only and unread, so an
//      operator does not wire a mnemonic into CI believing a script needs it;
//   3. the onboarding doc must describe `acton doctor` as an opt-in remote probe
//      and `acton verify` as a separate, owner-approved release gate rather than
//      a routine local step.
//
// The ignore assertions use `git check-ignore` when the checkout really is a git
// repository (so the assertion fails if a pattern stops matching) and fall back
// to the literal pattern list otherwise (packaged/source archives have no .git).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const gitignore = readFileSync(join(root, '.gitignore'), 'utf8');
const envTemplate = readFileSync(join(root, '.env.example'), 'utf8');
const workspaceDoc = readFileSync(join(root, 'docs', 'ACTON_DEV_WORKSPACE.md'), 'utf8');
const isGitCheckout = existsSync(join(root, '.git'));

const LOCAL_STATE = [
    '.studio/',
    'tolk/.acton-localnet/',
    'tolk/wallets.toml',
    'tolk/global.wallets.toml',
    'tolk/libraries.toml',
    'tolk/global.libraries.toml',
];

const TRACKED_SOURCES = [
    'tolk/Acton.toml',
    'tolk/contracts/QuasarMaster.tolk',
    'tolk/tests',
    'docs/ACTON_DEV_WORKSPACE.md',
];

function ignoredByGit(path: string): boolean {
    try {
        execFileSync('git', ['check-ignore', '-q', '--', path], { cwd: root, stdio: 'ignore' });
        return true;
    } catch (error) {
        if ((error as { status?: number }).status === 1) return false;
        throw error;
    }
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('machine-local Acton state cannot be committed', () => {
    for (const path of LOCAL_STATE) {
        // Pattern must be present regardless of how git evaluates it, so the
        // intent stays readable in a source archive.
        assert.match(
            gitignore,
            new RegExp(`^${escapeRegExp(path)}$`, 'm'),
            `.gitignore must list ${path}`,
        );
        if (isGitCheckout) {
            assert.equal(ignoredByGit(path), true, `${path} must be git-ignored`);
        }
    }
});

test('Tolk sources and the workspace guide stay trackable', () => {
    for (const path of TRACKED_SOURCES) {
        if (isGitCheckout) {
            assert.equal(ignoredByGit(path), false, `${path} must NOT be git-ignored`);
        }
    }
    // The narrower tolk/.gitignore keeps the same rules for the subproject.
    const tolkIgnore = readFileSync(join(root, 'tolk', '.gitignore'), 'utf8');
    assert.match(tolkIgnore, /^wallets\.toml$/m);
    assert.match(tolkIgnore, /^global\.wallets\.toml$/m);
    assert.doesNotMatch(tolkIgnore, /^contracts\/?$/m, 'tolk/contracts must stay versioned');
});

test('.env.example separates legacy-only deployment variables', () => {
    assert.match(envTemplate, /LEGACY-ONLY/, 'the template must label unused legacy variables');
    // The three deployment variables are documented as unread, not as required.
    for (const name of ['WALLET_MNEMONIC', 'TON_NETWORK', 'TONCENTER_API_KEY']) {
        assert.match(envTemplate, new RegExp(`^${name}=`, 'm'), `${name} stays documented`);
    }
    assert.match(
        envTemplate,
        /no tracked script reads these any more/,
        'legacy block must state that nothing reads the values',
    );
    assert.doesNotMatch(
        envTemplate,
        /scripts\/testnet_smoke\.ts|scripts\/deploy_all\.ts/,
        'removed scripts must not be cited as consumers of the legacy variables',
    );
});

test('the workspace guide gates doctor and verify', () => {
    assert.match(workspaceDoc, /acton doctor/);
    assert.match(
        workspaceDoc,
        /opt-in/i,
        'acton doctor must be described as an opt-in remote probe',
    );
    assert.match(
        workspaceDoc,
        /не входит в `npm test`/,
        'the guide must exclude doctor from the automated test pipeline',
    );
    assert.match(workspaceDoc, /acton verify/);
    assert.match(
        workspaceDoc,
        /отдельный release gate|release gate/i,
        'acton verify must be described as a separate release gate',
    );
    assert.match(
        workspaceDoc,
        /--dry-run/,
        'the guide must document the non-uploading dry-run mode',
    );
    assert.match(
        workspaceDoc,
        /--tonconnect|--net/,
        'the guide must name the network-touching flags as forbidden',
    );
    assert.doesNotMatch(
        workspaceDoc,
        new RegExp('github_pat_|ORACLE_SIGNING_KEY=[0-9a-f]{8}', 'i'),
        'no credential material belongs in the guide',
    );
});

test('the onboarding docs link the workspace guide', () => {
    for (const file of ['docs/CONTRIBUTING.md', 'tolk/README.md']) {
        const body = readFileSync(join(root, file), 'utf8');
        assert.match(
            body,
            /ACTON_DEV_WORKSPACE\.md/,
            `${file} must point at docs/ACTON_DEV_WORKSPACE.md`,
        );
    }
});
