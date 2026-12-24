import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery, useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import { Timer } from "lucide-react";
import { toast } from "sonner";

import { JobHealthAlert } from "@/components/admin/JobHealthAlert";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { useLastResult, type QueryResult } from "@/hooks/useLastResult";
import { formatSastDate } from "@/lib/dates";
import type { JobHealth } from "@/lib/jobHealth";
import { getErrorMessage } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

const HEALTH_REFRESH_MS = 5 * 60_000;

/**
 * Reads job health, again every five minutes because time alone changes it.
 *
 * @returns The latest result, the read error, or undefined while loading
 */
function useJobHealth() {
  const [tick, setTick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => {
      setTick(Date.now());
    }, HEALTH_REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const requests = useMemo(
    () => ({ health: { query: api.cronJobs.getJobHealth, args: { tick } } }),
    [tick]
  );
  // useQueries reports a failed read as a value, so the switches still work.
  const { health } = useQueries(requests) as {
    health: QueryResult<JobHealth>;
  };
  const last = useLastResult(health);
  return health instanceof Error ? health : last;
}

function JobRecord({ job }: { job: JobHealth["jobs"][number] }) {
  return (
    <p className="text-xs text-muted-foreground">
      {job.lastRunAt === null
        ? "No run recorded yet"
        : `Last run ${formatSastDate(job.lastRunAt)}`}
      {job.lastFailureAt !== null &&
        ` · Last failure ${formatSastDate(job.lastFailureAt)}: ${job.lastError ?? ""}`}
    </p>
  );
}

/**
 * Admin card listing every scheduled background job with an on/off switch.
 *
 * Each switch saves immediately; a disabled job's cron still fires but exits
 * before doing any work, so it consumes almost no database bandwidth. Each row
 * shows the job's last run and failure, under any current warnings.
 *
 * @returns The background-jobs card.
 */
export function CronJobsCard() {
  const jobs = useQuery(api.cronJobs.getCronJobs);
  const setCronJobEnabled = useMutation(api.cronJobs.setCronJobEnabled);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const health = useJobHealth();
  const records = health instanceof Error ? undefined : health?.jobs;

  const handleToggle = async (key: string, enabled: boolean) => {
    setPendingKey(key);
    try {
      await setCronJobEnabled({ key, enabled });
      toast.success(enabled ? "Job enabled" : "Job disabled");
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to update job"));
    } finally {
      setPendingKey(null);
    }
  };

  return (
    <Card className="lg:col-span-3">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="p-2 bg-muted rounded-lg">
            <Timer className="h-5 w-5 text-muted-foreground" />
          </div>
          <div>
            <CardTitle>Background jobs</CardTitle>
            <CardDescription>
              Choose which scheduled jobs run. Disabled jobs do no work, which
              keeps database usage down when the app is idle. Changes apply on
              each job&apos;s next scheduled run.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        <JobHealthAlert data={health} />
        {jobs === undefined ? (
          // A screen high, so the card below starts out of view, not moved.
          <div className="flex min-h-svh items-start justify-center pt-6">
            <LoadingIndicator />
          </div>
        ) : (
          <ul className="divide-y">
            {jobs.map((job) => {
              const record = records?.find((entry) => entry.key === job.key);
              return (
                <li
                  key={job.key}
                  className="flex items-start justify-between gap-4 py-4"
                >
                  <div className="min-w-0 space-y-1 break-words">
                    <Label htmlFor={`cron-${job.key}`}>{job.label}</Label>
                    <p className="text-xs text-muted-foreground">
                      {job.schedule} — {job.description}
                    </p>
                    {record && <JobRecord job={record} />}
                  </div>
                  <Switch
                    id={`cron-${job.key}`}
                    checked={job.enabled}
                    disabled={pendingKey === job.key}
                    onCheckedChange={(checked) => {
                      void handleToggle(job.key, checked);
                    }}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
