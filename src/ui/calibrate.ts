// Calibration (advanced view): measures genuine login pages as if the extension
// had never seen them. Whatever reaches a threshold would be a false alarm.

import type { Sample } from '../shared/types.ts';
import { getSettings } from '../shared/storage.ts';
import { $ } from './common.ts';
import { download, runPages } from './pages.ts';

const EXAMPLES = [
  'https://accounts.google.com/',
  'https://github.com/login',
  'https://gitlab.com/users/sign_in',
  'https://www.facebook.com/login',
  'https://www.instagram.com/accounts/login/',
  'https://www.linkedin.com/login',
  'https://www.paypal.com/signin',
  'https://www.dropbox.com/login',
  'https://www.netflix.com/login',
  'https://www.reddit.com/login/',
  'https://stackoverflow.com/users/login',
  'https://discord.com/login',
  'https://slack.com/signin',
  'https://id.atlassian.com/login',
  'https://wordpress.com/log-in',
  'https://login.yahoo.com/',
  'https://account.proton.me/login',
  'https://www.npmjs.com/login',
  'https://huggingface.co/login',
  'https://news.ycombinator.com/login',
];

let samples: Sample[] = [];

const describeSample = (s: Sample) => `score ${s.score}${s.closest ? `, ${Math.round(s.closest.similarity * 100)}% like ${s.closest.service}` : ''}`;

async function run(): Promise<void> {
  samples = [];
  const box = $('calibrate-urls') as HTMLTextAreaElement;
  $('calibrate-summary').textContent = '';
  ($('calibrate-export') as HTMLButtonElement).disabled = true;
  await runPages({
    box,
    button: $('calibrate') as HTMLButtonElement,
    log: $('calibrate-log'),
    request: (url, phone) => {
      return { type: 'measure-login', url, phone };
    },
    describe: (done) =>
      done
        .map(({ layout, response }) => {
          if (!response.sample) return layout;
          samples.push(response.sample);
          return `${layout}: ${describeSample(response.sample)}`;
        })
        .join(' · '),
  });
  await summarise();
}

async function summarise(): Promise<void> {
  if (!samples.length) return;
  const { suspiciousScore, visualThreshold } = await getSettings();
  const alarms = samples.filter((s) => s.score >= suspiciousScore);
  const top = samples.reduce((a, b) => (b.score > a.score ? b : a));
  const similar = samples.reduce((a, b) => ((b.closest?.similarity ?? 0) > (a.closest?.similarity ?? 0) ? b : a));
  $('calibrate-summary').textContent =
    `${samples.length} pages measured, ${alarms.length} would raise a false alarm (score ${suspiciousScore} or more). ` +
    `Highest score: ${top.score} (${top.host}). ` +
    (similar.closest ? `Closest to another service: ${similar.host}, ${similar.closest.similarity.toFixed(2)} with ${similar.closest.service} (threshold ${visualThreshold}).` : '');
  ($('calibrate-export') as HTMLButtonElement).disabled = false;
}

export function initCalibration(): void {
  $('calibrate-examples').addEventListener('click', () => {
    ($('calibrate-urls') as HTMLTextAreaElement).value = EXAMPLES.join('\n');
  });
  $('calibrate').addEventListener('click', () => {
    run().catch((e) => ($('calibrate-summary').textContent = `Error: ${e instanceof Error ? e.message : String(e)}`));
  });
  $('calibrate-export').addEventListener('click', async () => {
    const { suspiciousScore, dangerousScore, visualThreshold } = await getSettings();
    download('espresso-calibration.json', { format: 'espresso-calibration/1', thresholds: { suspiciousScore, dangerousScore, visualThreshold }, samples });
  });
}
