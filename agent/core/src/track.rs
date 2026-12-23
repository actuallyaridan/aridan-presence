// A song, as Cider or Now Playing describes it, and how it becomes an
// Activity for the site.

use crate::activity::{non_empty, now_ms, Activity, Assets, Timestamps, LISTENING};

pub struct Track {
    // What the site shows as the app: "Apple Music", "Spotify", "Firefox"...
    pub player: String,

    // "cider" or "nowplaying".
    pub source: &'static str,

    pub title: String,
    pub artist: String,
    pub album: String,

    // Only https addresses are kept. Some players hand over a file on disk
    // instead, which is no use to anyone looking at the website.
    pub artwork: Option<String>,

    // The song's own page, like a music.apple.com link.
    pub link: Option<String>,

    // How far into the song, and how long it is, in milliseconds.
    pub position_ms: u64,

    // How coarse position_ms is: 1000 for a player that cuts it down to whole
    // seconds, so it can be up to that much too low. 0 for an exact one.
    pub position_step_ms: u64,

    pub length_ms: Option<u64>,
}

impl Track {
    pub fn into_activity(self, start_ms: u64) -> Activity {
        let mut timestamps = Timestamps::default();
        timestamps.start = Some(start_ms);

        if let Some(length) = self.length_ms {
            timestamps.end = Some(start_ms + length);
        }

        let mut assets = Assets::default();
        assets.large_image = self.artwork;
        assets.large_text = non_empty(&self.album);

        // Laid out the way Cider fills in Discord's fields, so the site reads
        // it the same: song on the first line, artist on the second, album on
        // the cover.
        Activity {
            kind: LISTENING,
            name: self.player,
            source: self.source,
            details: non_empty(&self.title),
            state: non_empty(&self.artist),
            application_id: None,
            url: self.link,
            timestamps: Some(timestamps),
            assets: Some(assets),
        }
    }

    // Two reports of the same song from the same player count as one song.
    fn key(&self) -> String {
        format!("{}\n{}\n{}\n{}", self.player, self.title, self.artist, self.album)
    }
}

// Works out when the song started, and keeps that answer steady.
//
// The start is "now minus how far in", but every reading of "how far in" is a
// few milliseconds off, so working it out fresh each time gives a slightly
// different answer every time. The Worker would see a change in every single
// report and push it to every open page. So the first answer is kept until
// the song changes, or the gap is big enough to be a real skip or a pause.
//
// A player that only counts whole seconds needs more than that. Its position
// is anything up to a second too low, which makes the start up to a second too
// late, and the lyrics on the site with it. But each reading still says the
// start is somewhere in a one second window, and the windows of different
// readings only partly overlap. The start has to be where they all do, so
// that overlap is kept, and it gets smaller as the song plays.
pub struct TrackClock {
    key: String,
    start_ms: u64,

    // The overlap: the start is no earlier and no later than these.
    earliest_ms: u64,
    latest_ms: u64,
}

// Anything closer than this is the same moment, measured twice.
const DRIFT_MS: u64 = 2000;

// How far a reading may miss the overlap before it means a skip or a pause.
const WINDOW_SLACK_MS: u64 = 150;

// Better answers closer than this to the last one are not worth a report.
const WORTH_MOVING_MS: u64 = 100;

impl TrackClock {
    pub fn new() -> TrackClock {
        TrackClock {
            key: String::new(),
            start_ms: 0,
            earliest_ms: 0,
            latest_ms: 0,
        }
    }

    pub fn start_of(&mut self, track: &Track) -> u64 {
        self.start_at(track, now_ms())
    }

    // start_of() with the time passed in, so the tests can choose it.
    fn start_at(&mut self, track: &Track, now: u64) -> u64 {
        let measured = now.saturating_sub(track.position_ms);
        let key = track.key();
        let same_song = key == self.key;

        if track.position_step_ms > 0 {
            let earliest = measured.saturating_sub(track.position_step_ms);

            let overlaps = earliest <= self.latest_ms + WINDOW_SLACK_MS
                && measured + WINDOW_SLACK_MS >= self.earliest_ms;

            if same_song && overlaps {
                self.narrow(earliest, measured);
                return self.start_ms;
            }

            // The middle, until more readings say which half it is in.
            self.key = key;
            self.earliest_ms = earliest;
            self.latest_ms = measured;
            self.start_ms = middle(earliest, measured);
            return self.start_ms;
        }

        let close_enough = measured.abs_diff(self.start_ms) < DRIFT_MS;

        if same_song && close_enough {
            return self.start_ms;
        }

        self.key = key;
        self.start_ms = measured;
        measured
    }

    fn narrow(&mut self, earliest: u64, latest: u64) {
        self.earliest_ms = self.earliest_ms.max(earliest);
        self.latest_ms = self.latest_ms.min(latest);

        // Readings are a few milliseconds off, so a very small overlap can
        // end up inside out. The answer is then between the two.
        if self.earliest_ms > self.latest_ms {
            let between = middle(self.latest_ms, self.earliest_ms);
            self.earliest_ms = between;
            self.latest_ms = between;
        }

        let better = middle(self.earliest_ms, self.latest_ms);
        if better.abs_diff(self.start_ms) >= WORTH_MOVING_MS {
            self.start_ms = better;
        }
    }
}

fn middle(low: u64, high: u64) -> u64 {
    low + (high - low) / 2
}

#[cfg(test)]
mod tests {
    use super::*;

    const STARTED: u64 = 1_000_000;

    fn track(position_ms: u64, position_step_ms: u64) -> Track {
        Track {
            player: String::from("Apple Music"),
            source: "nowplaying",
            title: String::from("Song"),
            artist: String::from("Artist"),
            album: String::from("Album"),
            artwork: None,
            link: None,
            position_ms: position_ms,
            position_step_ms: position_step_ms,
            length_ms: None,
        }
    }

    // What the Apple Music app does: a new position every 1.025 seconds, cut
    // down to whole seconds, with the time since then added on.
    fn whole_seconds(played_ms: u64) -> Track {
        let updated = played_ms / 1025 * 1025;
        track(updated / 1000 * 1000 + (played_ms - updated), 1000)
    }

    #[test]
    fn finds_the_start_from_whole_seconds() {
        let mut clock = TrackClock::new();
        let mut start = 0;

        for played in (500..60_000).step_by(3000) {
            start = clock.start_at(&whole_seconds(played), STARTED + played);
            assert!(start.abs_diff(STARTED) <= 600);
        }

        assert!(start.abs_diff(STARTED) <= 200);
    }

    #[test]
    fn follows_a_pause_and_a_skip() {
        let mut clock = TrackClock::new();

        for played in (500..60_000).step_by(3000) {
            clock.start_at(&whole_seconds(played), STARTED + played);
        }

        // Five seconds paused, then thirty skipped.
        let start = clock.start_at(&whole_seconds(61_000), STARTED + 66_000);
        assert!(start.abs_diff(STARTED + 5000) <= 600);

        let start = clock.start_at(&whole_seconds(94_000), STARTED + 69_000);
        assert!(start.abs_diff(STARTED - 25_000) <= 600);
    }

    #[test]
    fn keeps_an_exact_start_steady() {
        let mut clock = TrackClock::new();

        assert_eq!(clock.start_at(&track(10_000, 0), STARTED + 10_000), STARTED);
        assert_eq!(clock.start_at(&track(13_000, 0), STARTED + 13_040), STARTED);
        assert_eq!(clock.start_at(&track(60_000, 0), STARTED + 16_000), STARTED - 44_000);
    }
}
