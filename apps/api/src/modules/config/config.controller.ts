import { Controller, Get, NotFoundException, Param } from '@nestjs/common';

import thresholdConfig from '@facemark/model-config/thresholds.json';

export interface ThresholdResponse {
  modelVersion: string;
  tAccept: number;
  tReject: number;
  sinkScore: number;
  /** True when no eval-harness report backs these numbers. Surfaced in the UI. */
  provisional: boolean;
  source: string;
}

/**
 * Decision thresholds, served from config keyed by model version.
 *
 * CLAUDE.md rule 7: never a constant in client code, never hand-tuned in the client.
 * The client asks for the thresholds belonging to the model it has bundled, and gets
 * told plainly whether they have been validated.
 */
@Controller({ path: 'config', version: '1' })
export class ConfigController {
  @Get('thresholds/:modelVersion')
  get(@Param('modelVersion') modelVersion: string): ThresholdResponse {
    const entry = (thresholdConfig.thresholds as Record<string, ThresholdEntry | undefined>)[
      modelVersion
    ];

    if (!entry) {
      // Refusing beats falling back to some other version's numbers, which would be a
      // cross-version threshold — the same class of error as a cross-version match.
      throw new NotFoundException(
        `No thresholds configured for model version "${modelVersion}". ` +
          'Run the eval harness and add them to packages/model-config/thresholds.json.',
      );
    }

    return {
      modelVersion,
      tAccept: entry.t_accept,
      tReject: entry.t_reject,
      sinkScore: entry.sink_score,
      provisional: entry.provisional === true,
      source: entry.source,
    };
  }
}

interface ThresholdEntry {
  t_accept: number;
  t_reject: number;
  sink_score: number;
  provisional?: boolean;
  source: string;
}
