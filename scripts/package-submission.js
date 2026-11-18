const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist', 'Northstar-Air-Submission.zip');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'northstar-submission-'));
const folder = path.join(temporary, 'Northstar-Air');
const directories = ['views', 'public', 'data', 'scripts', 'test', 'test-support', 'docs', 'ios'];
const required = ['package.json', 'package-lock.json', '.env.example', 'schema.sql', 'seed.sql', 'README.md',
  'Problem_Definition.docx', 'Problem_Analysis.docx', 'Solution_Synthesis.docx',
  'Implementation_Report.docx', 'Test_and_Evaluation.docx', 'CHANGELOG.md', 'CODEX_DEVELOPMENT_LOG.md', 'Links.txt'];
const excluded = new Set(['node_modules', '.git', '.DS_Store', 'DerivedData', 'xcuserdata', 'archive']);
const manifest = [];

function copyFile(relative) {
  const source = path.join(root, relative);
  if (!fs.lstatSync(source).isFile()) return; // Never follow symlinks into private files.
  const destination = path.join(folder, relative);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
  manifest.push(`${crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')}  ${relative}`);
}

function copyDirectory(relative) {
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    if (excluded.has(entry.name) || entry.name.startsWith('.') || entry.name.startsWith('~$') ||
        /\.(?:db|bak|log|xcuserstate)(?:-|$)/i.test(entry.name)) continue;
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) copyDirectory(child);
    else if (entry.isFile()) copyFile(child);
  }
}

try {
  for (const file of required) if (!fs.existsSync(path.join(root, file))) throw new Error(`Missing required submission file: ${file}`);
  fs.mkdirSync(folder);
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && (required.includes(entry.name) || /\.(?:js|sql|docx)$/.test(entry.name) || entry.name === 'YouTube_Presentation_Script.docx')) copyFile(entry.name);
  }
  for (const directory of directories) if (fs.existsSync(path.join(root, directory))) copyDirectory(directory);
  fs.writeFileSync(path.join(folder, 'SHA256SUMS.txt'), `${manifest.sort().join('\n')}\n`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const archive = path.join(temporary, 'submission.zip');
  const result = spawnSync('/usr/bin/zip', ['-q', '-r', archive, 'Northstar-Air'], { cwd: temporary, encoding: 'utf8' });
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr || 'ZIP creation failed.');
  fs.copyFileSync(archive, output);
  console.log(`Packaged ${manifest.length} files: ${output}`);
  if (/TO ADD AFTER RECORDING/.test(fs.readFileSync(path.join(root, 'Links.txt'), 'utf8'))) {
    console.log('Recording-ready package: add the YouTube URL to Links.txt and your resume, then rerun npm run submission:package.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
