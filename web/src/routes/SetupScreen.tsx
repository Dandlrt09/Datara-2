// `/app/setup`: the first configuration, as its own screen.
//
// It is a route and not a mode of Ajustes (direction A: the wizard is a moment
// of the app, not a preference). The screen owns nothing but the guards: the
// steps, the order and the saves live in the guided flow, and the rules live in
// `useProviderSetup.ts`, exactly as they did when this was embedded.
//
// The same three states Ajustes resolves apply here — offline, loading, and a
// failed settings query — because the flow cannot persist anything without the
// stored row and its whitelist.

import { ErrorCard, QueryError } from "../components/ErrorCard";
import { Loading } from "../components/Loading";
import { queryUiState } from "../lib/queryState";
import GuidedFlow from "./settings/GuidedFlow";
import { useProviderSetup } from "./settings/useProviderSetup";

export default function SetupScreen() {
  const setup = useProviderSetup();
  const setupState = queryUiState({
    isPending: setup.isPending,
    isError: !!setup.settingsError,
    isFetching: setup.isFetching,
    fetchStatus: setup.fetchStatus,
  });

  if (setupState === "paused") {
    return (
      <ErrorCard
        variant="warning"
        title="Sin conexión"
        message="No se pudieron consultar tus datos porque el navegador está sin conexión. Vuelve a intentarlo cuando recuperes la red."
        actionLabel="Reintentar"
        onRetry={setup.refetchSettings}
      />
    );
  }

  if (setupState === "loading") return <Loading label="Cargando ajustes..." />;

  return (
    <QueryError error={setup.settingsError} onRetry={setup.refetchSettings}>
      <GuidedFlow setup={setup} layout="page" />
    </QueryError>
  );
}
