# GitOps

`charts/pulse-api` is the base Helm chart. Environment-specific overrides live under `gitops/envs/<environment>/<app>/values.yaml`, so each environment can change replicas, image settings, and env vars without editing the chart.

`gitops/argocd-apps/pulse-api-local-dev.yaml` is an Argo CD Application. It tracks the `main` branch of this repo, renders `charts/pulse-api` with the `local-dev` values file, and deploys into the `pulse-dev` namespace. Automated sync is enabled with prune and self-heal: a push to `main` is applied to the cluster, and any live drift is reverted to match git.
