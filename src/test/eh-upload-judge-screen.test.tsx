import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { readXlsx } from '../../scripts/xlsx';
import { PRACTICE_SHEET_PATH } from '../../scripts/ehPracticeSheet';
import { ehUploadWrites, planEhUpload } from '../services/ehUpload';
import { teamsForJudge } from '../services/booths';
import { storageService } from '../services/storageService';
import { INITIAL_COMPETITION } from '../data/seedData';
import type { CloudState } from '../services/cloud';

// EH Round 1 has no booths: every judge scores every team, so after the
// upload no judge ever sees "Ask staff to assign you a booth", and N in
// "X of N scored" is the team count from the upload. Made-up data only.

let cloudState: Partial<CloudState>;
vi.mock('../services/cloud', () => ({ useCloudState: () => cloudState }));

import { JudgeScoringPortal } from '../components/JudgeScoringPortal';

const uploaded = () => {
  const w = ehUploadWrites(INITIAL_COMPETITION, planEhUpload(readXlsx(readFileSync(PRACTICE_SHEET_PATH)), 1));
  const comp = {
    ...w.competition,
    rounds: w.competition.rounds.map((r) => (r.id === w.round1Id ? { ...r, status: 'live' as const } : r)),
  };
  storageService.saveCompetition(comp);
  return { comp, round: comp.rounds.find((r) => r.id === w.round1Id)! };
};

beforeEach(() => {
  localStorage.clear();
  storageService.resetToDefaults();
  cloudState = { enabled: true, connected: true, sends: {} };
});

describe('After the EH upload, every judge scores every team', () => {
  it('each Round 1 judge gets all 3 teams', () => {
    const { comp, round } = uploaded();
    const r1 = comp.judges.filter((j) => j.roster !== 'finale');
    expect(r1.map((j) => j.name)).toEqual(['Judge A', 'Judge B']);
    for (const j of r1) {
      expect(teamsForJudge(comp, round, j).map((t) => t.name)).toEqual(['Team Example 1', 'Team Example 2', 'Team Example 3']);
    }
  });

  it.each(['Judge A', 'Judge B'])('%s sees the teams, "0 of 3 scored", and never "Ask staff to assign you a booth"', (name) => {
    const { comp, round } = uploaded();
    const judge = comp.judges.find((j) => j.name === name)!;
    render(<JudgeScoringPortal competition={comp} activeRound={round} lockedJudgeId={judge.id} pinRound />);
    expect(screen.queryByText('Ask staff to assign you a booth')).not.toBeInTheDocument();
    expect(screen.getAllByText('Team Example 1').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Teams scored')).toHaveTextContent('0 of 3 scored');
  });
});
