// The old Album paths, the list and one album under an extra "albums"
// segment, moved to /album and /album/:id. Old links and bookmarks land on the
// new place with their query and hash kept.
import { Navigate, useLocation, useParams } from 'react-router-dom';

export default function AlbumsRedirect() {
  const { id } = useParams<{ id?: string }>();
  const { search, hash } = useLocation();
  const to = id ? `/album/${encodeURIComponent(id)}` : '/album';
  return <Navigate to={`${to}${search}${hash}`} replace />;
}
