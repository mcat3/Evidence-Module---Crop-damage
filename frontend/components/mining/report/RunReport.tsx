"use client";

import type { Job, JobResult } from "@/lib/mining/api";
import { hasFullView, modelOf, useModels } from "@/lib/mining/models";
import JobReport from "./JobReport";
import ModelResults from "./ModelResults";

/** A finished run's report: the full one for models this site knows (`hasFullView`), otherwise its numbers and files. */
export default function RunReport({ run, result }: { run: Job; result: JobResult }) {
  const model = modelOf(run);
  const { models } = useModels();
  return hasFullView(model) ? <JobReport job={run} result={result} />
    : <ModelResults job={run} model={models?.find(({ id }) => id === model) ?? null} />;
}
