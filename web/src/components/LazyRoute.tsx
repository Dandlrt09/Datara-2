import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useMemo,
  useState,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { ErrorCard } from "./ErrorCard";
import { Loading } from "./Loading";

export interface LazyRouteProps {
  /** Name of the screen; shown in the failure card's console log. */
  viewName: string;
  /** Dynamic import of the route chunk. Re-invoked on every retry. */
  load: () => Promise<{ default: ComponentType }>;
}

/**
 * A dynamic `import()` that cannot reach the network rejects with one of these
 * shapes. Anything else is a render error from the loaded view, which belongs
 * to the route's own `RouteErrorBoundary` (a different concern).
 */
const CHUNK_LOAD_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i;

function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_LOAD_ERROR.test(error.message);
}

interface LazyRouteBoundaryProps {
  viewName: string;
  onRetry: () => void;
  children: ReactNode;
}

interface LazyRouteBoundaryState {
  error: Error | null;
}

/**
 * Catches the rejected `import()` of a code-split route.
 *
 * React caches a rejected `lazy()` forever, so `LazyRoute` builds a fresh lazy
 * component per attempt and remounts this boundary with a new `key`; that is
 * what makes the retry actually re-run the import instead of replaying the
 * cached rejection. A render error from the loaded view is re-thrown so the
 * route's `RouteErrorBoundary` keeps handling it.
 */
class LazyRouteBoundary extends Component<
  LazyRouteBoundaryProps,
  LazyRouteBoundaryState
> {
  constructor(props: LazyRouteBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): LazyRouteBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (!isChunkLoadError(error)) return;
    // One line per failure, with the view name: a blank page must never be the
    // only evidence that the chunk could not be fetched.
    console.error(
      `No se pudo cargar la pantalla "${this.props.viewName}":`,
      error,
      info,
    );
  }

  render() {
    if (this.state.error) {
      if (!isChunkLoadError(this.state.error)) {
        throw this.state.error;
      }
      return (
        <ErrorCard
          variant="warning"
          title="No se pudo cargar esta pantalla"
          message="Revisa tu conexión e inténtalo de nuevo. Si el problema sigue, recarga la página."
          actionLabel="Reintentar"
          onRetry={this.props.onRetry}
        />
      );
    }
    return this.props.children;
  }
}

/**
 * F7 / T11: a code-split route that survives a chunk that cannot be fetched.
 *
 * A rejected dynamic `import()` (offline, or any cut mid-navigation) would
 * otherwise tear the whole tree down and leave a blank page. Here the failure
 * stays inside the route: the shell keeps its sidebar, the card says what
 * happened in neutral Spanish, and the retry re-runs the import.
 */
export function LazyRoute({ viewName, load }: LazyRouteProps): JSX.Element {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  // A new lazy component per attempt: React caches the rejected one, so reusing
  // it would replay the same rejection instead of re-running `load`.
  const LazyView = useMemo(() => lazy(load), [load, attempt]);

  return (
    <LazyRouteBoundary key={attempt} viewName={viewName} onRetry={retry}>
      <Suspense fallback={<Loading label="Cargando la pantalla…" />}>
        <LazyView />
      </Suspense>
    </LazyRouteBoundary>
  );
}
