// Category and overall scores out of 100.
import { CATEGORIES } from './checks/index.js';

const PENALTY = { critical: 30, warning: 12, notice: 4 };
const WEIGHTS = { indexing: 0.22, onpage: 0.22, content: 0.12, speed: 0.18, technical: 0.14, links: 0.12 };

export function scoreAudit(issues, psi, pageCount) {
  const categories = {};
  for (const key of Object.keys(CATEGORIES)) {
    let score = 100;
    for (const i of issues.filter((x) => x.category === key)) {
      // Page-level issues hurt more when they affect more of the site.
      const share = i.count ? Math.min(1, 0.4 + (i.count / Math.max(1, pageCount)) * 0.6) : 1;
      score -= PENALTY[i.severity] * share;
    }
    categories[key] = Math.max(0, Math.round(score));
  }
  if (psi?.ok && psi.scores.performance !== null) {
    categories.speed = Math.round((categories.speed + psi.scores.performance) / 2);
  }
  let overall = Math.round(Object.entries(WEIGHTS).reduce((sum, [k, w]) => sum + categories[k] * w, 0));
  // A site with critical problems should never look healthy overall.
  const critical = issues.filter((i) => i.severity === 'critical').length;
  if (critical) overall = Math.min(overall, 79 - (critical - 1) * 8);
  return { overall, grade: grade(overall), categories: Object.fromEntries(Object.entries(categories).map(([k, v]) => [k, { label: CATEGORIES[k], score: v }])) };
}

export function grade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 65) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}
