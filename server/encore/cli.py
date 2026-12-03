"""encore-run VIDEO_ID [--force] : run the pipeline once and print a report."""
import sys
import time

from .pipeline import Job, run


def main():
    vid = sys.argv[1]
    job = Job(vid, force="--force" in sys.argv)
    t = time.time()
    run(job)
    s = job.state
    print(f"{vid} {s.get('title')}  用时 {time.time() - t:.0f}s  字幕 {len(s['cues'])} 条")
    for x in s["songs"]:
        print(f"  {x['artist']} - {x['track']}: 对上 {x['matched']}/{x['lines']} 句, "
              f"{x['t0']:.0f}–{x['t1']:.0f}s, 与录音室差 {x['offset'][0]:+.0f}..{x['offset'][1]:+.0f}s")
    if "-v" in sys.argv:
        for c in s["cues"]:
            print(f"  {c['t']:7.1f} {c['kind']:6s} {c['text']}  |  {c['tr']}")


if __name__ == "__main__":
    main()
