"""Narrow, transactional bridge for Sound It DJ -> Rekordbox master.db.

Protocol: one JSON request on stdin, one JSON response on stdout. Diagnostics go
to stderr so Electron can reliably parse the response.
"""
import json
import logging
import os
import sys
import traceback


def canonical(path):
    return os.path.normcase(os.path.realpath(os.path.expanduser(path)))


def emit(value):
    sys.stdout.write(json.dumps(value, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def run(request):
    try:
        try:
            from pyrekordbox import MasterDatabase
        except ImportError:
            # pyrekordbox 0.4.x uses the earlier name and supports the Mac's
            # system Python 3.9, which is useful for local development builds.
            from pyrekordbox import Rekordbox6Database as MasterDatabase
    except Exception as exc:
        raise RuntimeError(
            "The Rekordbox adapter needs Python 3.9+ and pyrekordbox. "
            "Install electron/rekordbox-bridge/requirements.txt in that Python environment."
        ) from exc
    logging.getLogger("pyrekordbox").setLevel(logging.ERROR)

    db_path = os.path.realpath(request["dbPath"])
    if not os.path.isfile(db_path):
        raise RuntimeError("Rekordbox master.db was not found at the selected path.")
    db = MasterDatabase(path=db_path)
    try:
        if request.get("action") == "probe":
            return {"success": True, "trackCount": db.get_content().count(), "playlistCount": db.get_playlist().count()}
        if request.get("action") != "sync":
            raise RuntimeError("Unsupported bridge action.")

        tracks = request.get("tracks") or []
        playlists = request.get("playlists") or []
        indexed = {}
        for item in db.get_content():
            stored_path = item.FolderPath or ""
            full_path = stored_path if os.path.isfile(stored_path) else os.path.join(stored_path, item.FileNameL or "")
            indexed[canonical(full_path)] = item

        track_map = {}
        added_tracks = 0
        reused_tracks = 0
        missing_paths = []
        for track in tracks:
            source_id = str(track.get("id") or track.get("sourceId") or "")
            file_path = track.get("path") or ""
            if not source_id or not file_path or not os.path.isfile(file_path):
                if file_path:
                    missing_paths.append(file_path)
                continue
            key = canonical(file_path)
            content = indexed.get(key)
            if content is None:
                values = {}
                title = track.get("title") or track.get("filename")
                if title:
                    values["Title"] = str(title)[:255]
                artist_name = str(track.get("artist") or "").strip()
                if artist_name:
                    artist = db.get_artist(Name=artist_name).first()
                    if artist is None:
                        artist = db.add_artist(artist_name)
                    values["ArtistID"] = artist.ID
                bpm = track.get("bpm")
                if bpm:
                    try:
                        values["BPM"] = float(bpm)
                    except (ValueError, TypeError):
                        pass
                content = db.add_content(file_path, **values)
                indexed[key] = content
                added_tracks += 1
            else:
                reused_tracks += 1
            track_map[source_id] = content
            alias = track.get("sourceId") or track.get("source_id")
            if alias:
                track_map[str(alias)] = content

        # Reuse matching playlist nodes under the same parent to make repeated
        # syncs additive and idempotent. Rekordbox Attribute 1 denotes a folder.
        node_lookup = {}
        for node in db.get_playlist():
            node_lookup.setdefault((str(node.ParentID), node.Name), []).append(node)

        def get_or_create(name, parent, folder, all_matches=False):
            parent_id = str(getattr(parent, "ID", parent or "root"))
            candidates = node_lookup.get((parent_id, name), [])
            target_attribute = 1 if folder else 0
            matching = [candidate for candidate in candidates
                        if int(getattr(candidate, "Attribute", -1)) == target_attribute]
            matching.sort(key=lambda item: int(getattr(item, "Seq", 0) or 0))
            if matching:
                # Legacy XML imports may have left duplicate empty native
                # playlists. Keep those playlist objects and add the source
                # membership to each name/path match instead of creating more.
                return matching if all_matches else matching[0]
            created = (db.create_playlist_folder(name, parent=parent) if folder
                       else db.create_playlist(name, parent=parent))
            node_lookup.setdefault((str(created.ParentID), name), []).append(created)
            return [created] if all_matches else created

        folder_paths = request.get("folders") or []
        folders_by_source = {}
        for folder in folder_paths:
            current_parent = None
            parts = folder.get("path", [])
            for part in parts:
                current_parent = get_or_create(str(part), current_parent, True)
            folders_by_source[str(folder.get("id"))] = current_parent

        added_memberships = 0
        missing_memberships = 0
        playlist_count = 0
        verify_targets = []
        for playlist in playlists:
            source_id = str(playlist.get("id") or playlist.get("sourceId") or "")
            parent = folders_by_source.get(str(playlist.get("parentId")))
            rb_playlists = get_or_create(str(playlist.get("name") or "Sound It DJ Playlist"), parent, False, all_matches=True)
            playlist_count += 1
            source_ids = playlist.get("trackIds") or []
            for rb_playlist in rb_playlists:
                existing_ids = {str(song.ContentID) for song in (rb_playlist.Songs or [])}
                expected_ids = set(existing_ids)
                for track_id in source_ids:
                    content = track_map.get(str(track_id))
                    if content is None:
                        missing_memberships += 1
                        continue
                    if str(content.ID) not in existing_ids:
                        db.add_to_playlist(rb_playlist, content)
                        existing_ids.add(str(content.ID))
                        added_memberships += 1
                    expected_ids.add(str(content.ID))
                verify_targets.append((str(rb_playlist.ID), expected_ids))

        db.commit()
        # Reopen the session and verify the commit through fresh database reads.
        db.close()
        db.open()
        verified_tracks = db.get_content().count()
        verified_memberships = 0
        for playlist_id, expected_ids in verify_targets:
            saved = db.get_playlist(ID=playlist_id)
            saved_ids = {str(song.ContentID) for song in (saved.Songs or [])}
            verified_memberships += len(expected_ids & saved_ids)
            if not expected_ids.issubset(saved_ids):
                raise RuntimeError("Playlist membership verification failed after commit.")
        # The membership count is reported from the additive operations; track
        # counts are read back after commit. Rekordbox remains the authority.
        return {
            "success": True,
            "addedTracks": added_tracks,
            "reusedTracks": reused_tracks,
            "playlistCount": playlist_count,
            "addedMemberships": added_memberships,
            "missingPaths": missing_paths,
            "missingMemberships": missing_memberships,
            "verifiedTrackCount": verified_tracks,
            "verifiedMemberships": verified_memberships,
        }
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    try:
        payload = json.load(sys.stdin)
        emit(run(payload))
    except Exception as error:
        print(traceback.format_exc(), file=sys.stderr)
        emit({"success": False, "error": str(error)})
        sys.exit(1)
