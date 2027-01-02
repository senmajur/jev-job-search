package dev.jobsearch.phone;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/** Looks in the mailbox about every quarter of an hour, as often as Android allows, for something to tell. */
public final class CheckJob extends JobService {
    private static final int ID = 1;

    static void schedule(Context context) {
        JobScheduler js = context.getSystemService(JobScheduler.class);
        if (js.getPendingJob(ID) != null) return;
        js.schedule(new JobInfo.Builder(ID, new ComponentName(context, CheckJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(15 * 60_000L)
            .setPersisted(true)
            .build());
    }

    static void cancel(Context context) {
        context.getSystemService(JobScheduler.class).cancel(ID);
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            try {
                Sync sync = new Sync(this);
                if (sync.paired()) {
                    sync.refresh();
                    Widget.redraw(this);
                    Notices.check(this, sync, MainActivity.visible);
                }
            } catch (Exception e) {
                // No connection, or the mailbox is away: the next look is soon enough.
            }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
