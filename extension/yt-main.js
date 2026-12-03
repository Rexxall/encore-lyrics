// Runs in YouTube's own page context (manifest "world": "MAIN") for one job: publish the id of the video the
// player is actually playing. In the miniplayer the URL no longer says, and the extension's isolated world
// cannot call the player API itself.
(() => {
  const put = () => {
    try {
      const p = document.getElementById("movie_player");
      const id = p && p.getVideoData && p.getVideoData().video_id;
      if (id && document.documentElement.getAttribute("data-encore-vid") !== id)
        document.documentElement.setAttribute("data-encore-vid", id);
      // next in the playlist / mix (respects shuffle), so lyrics can be prepared before it starts
      const list = p.getPlaylist && p.getPlaylist(), i = p.getPlaylistIndex && p.getPlaylistIndex();
      const next = Array.isArray(list) && i >= 0 && i + 1 < list.length ? list[i + 1] : "";
      if (document.documentElement.getAttribute("data-encore-next") !== next)
        document.documentElement.setAttribute("data-encore-next", next);
    } catch { /* player not ready */ }
  };
  setInterval(put, 800);
  document.addEventListener("yt-navigate-finish", put);
})();
