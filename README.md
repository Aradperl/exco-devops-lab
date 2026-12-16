# exco-devops-lab

A local study lab on OrbStack Kubernetes. A small Node API (`pulse-api`) and Redis are declared in Git, rendered by Helm, deployed by Argo CD into `pulse-dev`, shifted with an Argo Rollouts canary, and checked by an Argo Workflows DAG.

This file is the map. Each section says what the layer is for, which file in this repo configures it, and the commands to inspect it later.

## Overview and high-level architecture

`pulse-api` is a single-process HTTP server. It does not embed a database. A hit counter lives in Redis under the key `hits`.

| Route | What it does |
| --- | --- |
| `GET /health` | Returns `{"status":"ok","version":"<APP_VERSION>"}`. Readiness and liveness use this. |
| `GET /count` | Reads `hits` from Redis. |
| `POST /hit` | `INCR`s `hits` in Redis and returns the new count. No request body. |

The process reads three environment variables (`apps/pulse-api/server.js`):

| Variable | Role in this lab |
| --- | --- |
| `PORT` | Listen port. `3000`. |
| `REDIS_URL` | `redis://redis:6379`. The host `redis` is the Kubernetes Service name. |
| `APP_VERSION` | String returned by every JSON response. This is how you tell stable and canary apart. The image tag does not change the code path. |

The running stack is in namespace **`pulse-dev`** on the local OrbStack cluster. Argo CD (namespace `argocd`) copies Git into that namespace. Terraform creates the namespace. The Helm chart creates the Rollout, the API Service, and Redis.

Two namespaces show up in the repo on purpose:

| Namespace | Who creates it | What it is |
| --- | --- | --- |
| `pulse` | Nobody in the current flow. It is hardcoded in `k8s-manual/`. | The first, hand-written Deployment exercise. Not what Argo CD deploys. |
| `pulse-dev` | Terragrunt stack `infra/envs/local-dev`. | The live local environment. Argo CD destination and the smoke-test Workflow namespace. |

```text
OrbStack Kubernetes  (kubeconfig: ~/.kube/config)

apps/pulse-api/server.js
        │
        │  docker build -t pulse-api:v1 / pulse-api:v2
        │  imagePullPolicy: Never  (use the local image, do not pull)
        ▼
local images pulse-api:v1 and pulse-api:v2
        │
        │  image repo + tag come from values
        ▼
charts/pulse-api/                         gitops/envs/local-dev/pulse-api/values.yaml
  templates/rollout.yaml   ◄── rendered with ──  replicaCount: 4
  templates/service.yaml                    image tag v2, pullPolicy Never
  templates/redis.yaml                      APP_VERSION=v2-canary, redis.enabled
        │
        │  Argo CD Application gitops/argocd-apps/pulse-api-local-dev.yaml
        │  tracks main, path charts/pulse-api, automated prune + selfHeal
        ▼
namespace pulse-dev
  Rollout/pulse-api     canary weights 25 → pause → 50 → 10s → 75 → 10s → 100
  Service/pulse-api     ClusterIP :3000   selector app=pulse-api
  Deployment/redis      redis:7-alpine
  Service/redis         ClusterIP :6379   DNS name used by REDIS_URL
        │
        │  workflows/pulse-smoke-test.yaml   (submitted by hand, not by Argo CD)
        ▼
Argo Workflows DAG
  check-health → check-redis-roundtrip → report-summary

Beside that deploy path, Terraform only prepares the namespace:

infra/envs/local-dev/terragrunt.hcl
        │  uses module infra/modules/pulse-env
        ▼
Namespace pulse-dev  (labels environment=local-dev, managed-by=terraform)
ConfigMap pulse-env-config  (ENVIRONMENT, LOG_LEVEL)
```

Terraform does **not** install the API. The chart does not read `pulse-env-config`. The pod environment comes from Helm `env:`. The ConfigMap is the IaC sample: "this environment exists, and its name and log level are data."

There is no ingress and no service mesh. The Service load-balances across every ready pod. During a canary, about 1 of 4 requests hits the new pod because 25% of 4 replicas is 1 pod. `setWeight` is a replica split here, not an Istio weight.

## Repository structure

Generated caches (`.terraform/`, `.terragrunt-cache/`, `*.tfstate*`, generated `provider.tf`) are gitignored. They are not part of the design.

```text
exco-devops-lab/
├── README.md                          this guide
├── .gitignore                         Terraform/Terragrunt junk
├── apps/pulse-api/                    the only application
│   ├── server.js                      HTTP routes and Redis client
│   ├── package.json                   dependency: redis ^4.7.0
│   ├── Dockerfile                     node:22-alpine, listens on 3000
│   └── .dockerignore                  skips node_modules
├── k8s-manual/                        first exercise, plain manifests
│   ├── pulse-api.yaml                 Deployment + Service, namespace pulse
│   └── redis.yaml                     Deployment + Service, namespace pulse
├── charts/pulse-api/                  base Helm chart (what Argo CD renders)
│   ├── Chart.yaml                     name pulse-api, version 0.1.0, appVersion v1
│   ├── values.yaml                    chart defaults
│   └── templates/
│       ├── rollout.yaml               Argo Rollout, canary steps
│       ├── service.yaml               ClusterIP for pulse-api
│       └── redis.yaml                 Redis, only if redis.enabled
├── gitops/                            desired state for an environment
│   ├── README.md                      short note on values vs the chart
│   ├── argocd-apps/
│   │   └── pulse-api-local-dev.yaml   Argo CD Application
│   └── envs/local-dev/pulse-api/
│       └── values.yaml                local-dev overrides
├── infra/                             namespace as code
│   ├── modules/pulse-env/
│   │   ├── main.tf                    namespace + configmap
│   │   ├── variables.tf               namespace_name, environment, log level
│   │   └── outputs.tf                 namespace, config_map_name
│   └── envs/
│       ├── root.hcl                   shared kubeconfig provider
│       └── local-dev/terragrunt.hcl   inputs for pulse-dev
└── workflows/
    └── pulse-smoke-test.yaml          post-deploy DAG, submitted manually
```

| Path | Role |
| --- | --- |
| `apps/pulse-api/server.js` | The whole API. Three routes, one Redis key. |
| `apps/pulse-api/Dockerfile` | Production-style image: install deps, copy `server.js`, run as user `node`. |
| `k8s-manual/*.yaml` | What a Deployment looks like before Helm, Rollouts, or GitOps. Targets namespace `pulse`, image `pulse-api:v1`, `APP_VERSION=v1`. |
| `charts/pulse-api/templates/rollout.yaml` | Replaces that Deployment. Same pod spec, plus the canary strategy. |
| `charts/pulse-api/templates/service.yaml` | Stable ClusterIP named `pulse-api` on port 3000. |
| `charts/pulse-api/templates/redis.yaml` | One Redis pod and a Service named `redis`, so `REDIS_URL` can stay `redis://redis:6379`. |
| `charts/pulse-api/values.yaml` | Defaults used by `helm template` / `helm install` when you do not pass another file. |
| `gitops/envs/local-dev/pulse-api/values.yaml` | The file Argo CD actually overlays for local-dev. This is the file to edit for a canary. |
| `gitops/argocd-apps/pulse-api-local-dev.yaml` | Tells Argo CD which repo, branch, chart path, values file, and namespace to sync. |
| `infra/modules/pulse-env/` | Reusable module. One namespace and one ConfigMap. No Deployments. |
| `infra/envs/root.hcl` | DRY provider: every env generates the same `provider.tf`. |
| `infra/envs/local-dev/terragrunt.hcl` | One environment: namespace `pulse-dev`, log level `debug`. |
| `workflows/pulse-smoke-test.yaml` | A Workflow (not a template). `generateName` means each submit gets a new name. |

## Step-by-step build and technology guide

### Stage 1: Application and containers

**Problem.** You need a tiny app with a real dependency (Redis) and a version string you can see in HTTP, so later stages have something to deploy, shift, and probe.

**What is in the repo.**

- `apps/pulse-api/server.js` uses only Node's `http` module plus the `redis` client.
- `apps/pulse-api/Dockerfile` is `node:22-alpine`. It copies `package.json` first so `npm install --omit=dev` is cached, then copies `server.js`. `ENV PORT=3000`, `EXPOSE 3000`, `USER node`.
- Version is **not** baked into the image. `APP_VERSION` is an env var. `pulse-api:v1` and `pulse-api:v2` can be the same bits. Rollouts tells them apart by image tag. Clients tell them apart by `APP_VERSION` in the JSON.
- `imagePullPolicy: Never` is set in the chart values and in `k8s-manual/pulse-api.yaml`. OrbStack's Kubernetes uses the same image store as `docker build`. `Never` means "if the tag is not local, fail" instead of pulling `pulse-api:v2` from Docker Hub (where this tag is not published).

**Commands.**

```bash
docker build -t pulse-api:v1 apps/pulse-api
docker build -t pulse-api:v2 apps/pulse-api

# same bytes, second tag, when you only need Rollouts to see a new tag
docker tag pulse-api:v1 pulse-api:v2

docker images pulse-api
```

Build both tags before a rollout that references them. A missing local tag plus `pullPolicy: Never` becomes `ErrImageNeverPull`.

### Stage 2: Helm templating

**Problem.** `k8s-manual/` duplicates the API and Redis YAML, and the namespace, image, and env are hardcoded. Helm keeps one chart and lets each environment pass values.

**What is in the repo.**

`charts/pulse-api/Chart.yaml`: application chart, `version: 0.1.0`, `appVersion: "v1"`. `appVersion` is chart metadata. The running version string is still the `APP_VERSION` env var.

`charts/pulse-api/values.yaml` (chart defaults, current working tree):

| Key | Value |
| --- | --- |
| `replicaCount` | `4` |
| `image.repository` / `tag` / `pullPolicy` | `pulse-api` / `v2` / `Never` |
| `service.type` / `port` | `ClusterIP` / `3000` |
| `env.PORT` | `"3000"` |
| `env.REDIS_URL` | `redis://redis:6379` |
| `env.APP_VERSION` | `v2-canary` |
| `redis.enabled` / `image` / `port` | `true` / `redis:7-alpine` / `6379` |

`gitops/envs/local-dev/pulse-api/values.yaml` overrides `replicaCount`, `image`, `env`, and `redis.enabled`. It does **not** repeat `service` or the Redis image. Those stay on the chart defaults. Argo CD passes this file as a Helm `-f`. When both files agree, local-dev is explicit in GitOps and the chart still renders the same thing if you template it alone.

Templates:

- `rollout.yaml` — `kind: Rollout`, name `pulse-api`, replicas from `replicaCount`, pod label `app: pulse-api`, image `repository:tag`, env map ranged from `.Values.env`, HTTP probes on `/health`.
- `service.yaml` — name `{{ .Chart.Name }}` (`pulse-api`), selector `app: pulse-api`, port from `service.port`.
- `redis.yaml` — wrapped in `{{- if .Values.redis.enabled }}`. Deployment name `redis` (1 replica, not taken from `replicaCount`) and ClusterIP `redis`. The Service name must stay `redis` or `REDIS_URL` breaks.

The chart does not set `metadata.namespace`. Helm/Argo CD sets it at install time (`pulse-dev`).

**Commands.**

```bash
helm template pulse-api charts/pulse-api \
  -f gitops/envs/local-dev/pulse-api/values.yaml

helm template pulse-api charts/pulse-api \
  -f gitops/envs/local-dev/pulse-api/values.yaml \
  --set redis.enabled=false
```

### Stage 3: Infrastructure as code — Terraform and Terragrunt

**Problem.** Creating a namespace by hand does not record who owns it or what environment it is. Copy-pasting a `provider "kubernetes"` block into every stack drifts.

**What Terraform manages here.** Only `infra/modules/pulse-env/main.tf`:

- Provider constraint `hashicorp/kubernetes` `~> 2.30`.
- `kubernetes_namespace` named `var.namespace_name`, labels `environment` and `managed-by=terraform`.
- `kubernetes_config_map` named `pulse-env-config` in that namespace. Data: `ENVIRONMENT`, `LOG_LEVEL` (default `info`).

It does not manage the Rollout, Service, Redis, Argo CD, or Workflows.

**How Terragrunt stays DRY.**

| File | Job |
| --- | --- |
| `infra/envs/root.hcl` | `generate "provider"` writes `provider.tf` with `config_path = "~/.kube/config"`. `if_exists = overwrite_terragrunt`. |
| `infra/envs/local-dev/terragrunt.hcl` | `include` of `root.hcl`, `terraform.source = "../../modules/pulse-env"`, inputs `namespace_name = "pulse-dev"`, `environment = "local-dev"`, `default_log_level = "debug"`. |

A second environment would be a new folder next to `local-dev` with different inputs, still including `root.hcl`. The module stays untouched.

`provider.tf` is generated into the Terragrunt cache and is listed in `.gitignore`, along with `.terraform/`, `.terragrunt-cache/`, and `*.tfstate*`.

**Commands.**

```bash
cd infra/envs/local-dev
terragrunt init
terragrunt plan
terragrunt apply

kubectl get ns pulse-dev --show-labels
kubectl -n pulse-dev get configmap pulse-env-config -o yaml
```

Apply this before the first Argo CD sync so the destination namespace exists. Labels should show `environment=local-dev` and `managed-by=terraform`.

### Stage 4: GitOps continuous delivery — Argo CD

**Problem.** `helm upgrade` from a laptop is not recorded, and the cluster can drift from the last command you remember running. GitOps makes `main` the desired state. The cluster follows it.

**What is in the repo.** `gitops/argocd-apps/pulse-api-local-dev.yaml`:

| Field | Value |
| --- | --- |
| Kind / name / namespace | `Application` `pulse-api-local-dev` in `argocd` |
| `spec.project` | `default` |
| `spec.source.repoURL` | `https://github.com/Aradperl/exco-devops-lab.git` |
| `spec.source.targetRevision` | `main` |
| `spec.source.path` | `charts/pulse-api` |
| `helm.valueFiles` | `../../gitops/envs/local-dev/pulse-api/values.yaml` (relative to the chart directory) |
| `spec.destination.server` | `https://kubernetes.default.svc` (the cluster Argo CD is installed in) |
| `spec.destination.namespace` | `pulse-dev` |
| `syncPolicy.automated.prune` | `true` — delete resources removed from Git |
| `syncPolicy.automated.selfHeal` | `true` — if someone `kubectl edit`s or aborts a rollout, Argo CD puts Git back |

Flow when you change local-dev values: commit, push `main`, Argo CD refreshes, renders the chart with the values file, applies into `pulse-dev`.

`valueFiles` is relative to `charts/pulse-api`, so `../../gitops/...` walks up to the repo root and into `gitops/`. That only works because the chart and the values file are in the **same** Git repo.

**Commands.**

```bash
# UI. 8080 on the laptop was already taken; 8443 is the local port.
# The Service port is 443, which forwards to the server container's 8080.
kubectl port-forward svc/argocd-server -n argocd 8443:443
# open https://localhost:8443

kubectl -n argocd get secret argocd-initial-admin-secret \
  -o jsonpath='{.data.password}' | base64 -d; echo

kubectl -n argocd get app pulse-api-local-dev -o wide

# do not wait for the poll interval
kubectl -n argocd patch app pulse-api-local-dev --type merge -p \
  '{"metadata":{"annotations":{"argocd.argoproj.io/refresh":"hard"}},"operation":{"initiatedBy":{"username":"admin"},"sync":{}}}'
```

Apply the Application once so Argo CD knows it exists:

```bash
kubectl apply -f gitops/argocd-apps/pulse-api-local-dev.yaml
```

After that, edits to the chart and to `gitops/envs/...` arrive through Git. You do not re-apply the rendered manifests.

### Stage 5: Progressive delivery — Argo Rollouts (canary)

**Problem.** A Deployment replaces pods according to `maxUnavailable` / `maxSurge` and sends them traffic as soon as they are Ready. You cannot stop at "1 new pod, look at it, then continue" without extra tooling.

**What changed.** `charts/pulse-api/templates/deployment.yaml` was removed. `templates/rollout.yaml` is an `argoproj.io/v1alpha1` `Rollout`. The pod template is the same idea as the old Deployment: image, env, `/health` probes, label `app: pulse-api`. The Service is unchanged, so it selects both stable and canary pods.

**Why `replicaCount: 4`.** Canary math is `replicas * weight / 100`. 25% of 1 replica is not a clean extra pod. 25% of 4 is exactly 1 new pod beside 3 old ones. 50% is 2 and 2. 75% is 3 new and 1 old. That is why both `charts/pulse-api/values.yaml` and `gitops/envs/local-dev/pulse-api/values.yaml` set `replicaCount: 4`.

**Steps in `rollout.yaml`.**

| Step | Meaning |
| --- | --- |
| `setWeight: 25` | Scale the canary ReplicaSet to 25% (1 pod when replicas is 4). |
| `pause: {}` | Wait forever. Nothing continues until you promote. |
| `setWeight: 50` | 2 canary pods. |
| `pause: { duration: 10s }` | Wait 10 seconds, then continue on its own. |
| `setWeight: 75` | 3 canary pods. |
| `pause: { duration: 10s }` | Wait 10 seconds. |
| (end of steps) | The controller moves the rest to 100% and scales the old ReplicaSet down. |

A new Rollout spec (image tag or pod template change) starts this sequence again. Changing only a pause in the strategy also changes the spec.

There is no `trafficRouting` block. No Nginx, Istio, or ALB. Weight changes replica counts. The ClusterIP still round-robins ready pods. Curl `/health` a few times and read `version`.

**Commands.**

```bash
kubectl argo rollouts get rollout pulse-api -n pulse-dev --watch
kubectl argo rollouts promote pulse-api -n pulse-dev
kubectl argo rollouts abort pulse-api -n pulse-dev

kubectl -n pulse-dev get pods -l app=pulse-api \
  -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.spec.containers[0].image}{"\t"}{.status.phase}{"\n"}{end}'
```

**Abort does not stick while `selfHeal: true`.** `abort` edits the live Rollout back toward the stable ReplicaSet. Argo CD compares that to Git, sees drift, and syncs the canary spec again. The abort is undone.

To keep the rollback:

1. `git revert` the commit that set `image.tag: v2` / `APP_VERSION: v2-canary` (or change those values back and commit).
2. `git push`.
3. Hard-refresh the Application if you do not want to wait.

Abort in the cluster, then leave Git pointing at `v2`, and self-heal will start the canary again.

### Stage 6: Post-deploy verification — Argo Workflows (DAG)

**Problem.** A green Rollout only means probes passed. It does not mean Redis accepted an increment. A workflow is a repeatable check you can run after a promote.

**What is in the repo.** `workflows/pulse-smoke-test.yaml` is a `Workflow` (not a CronWorkflow, not a WorkflowTemplate).

| Field | Value |
| --- | --- |
| `generateName` | `pulse-smoke-test-` |
| `namespace` | `pulse-dev` |
| `entrypoint` | `smoke-dag` |
| `serviceAccountName` | `default` (the `default` ServiceAccount in `pulse-dev`) |

DAG tasks, in order:

1. **`check-health`** — `curlimages/curl:8.11.1`. Runs `curl -sf http://pulse-api.pulse-dev.svc.cluster.local:3000/health` and prints the JSON. `-f` fails the container on HTTP errors.
2. **`check-redis-roundtrip`** — `depends: check-health`. Same curl image. `GET /count`, then `POST /hit` (no body; that matches `server.js`), then `GET /count` again. The step exits 1 if the integer `count` does not increase. This is the Redis integration check.
3. **`report-summary`** — `depends: check-redis-roundtrip`. `alpine:3.20`. Prints that the `pulse-api` checks in `pulse-dev` passed. It only starts if the roundtrip succeeded.

The workflow is not in the Helm chart and not in the Argo CD Application. Syncing Git does not run it. You submit it.

**RBAC.** Pods run as `pulse-dev:default`. That account needs a `Role` and `RoleBinding` in `pulse-dev` so the executor can `create` and `patch` `workflowtaskresults`. Those objects were applied to the cluster. They are **not** files in this repo. If a step dies immediately with a forbidden error on `workflowtaskresults`, that binding is missing.

**Commands.**

```bash
# create, not apply: generateName must mint a new name each run
argo submit -n pulse-dev workflows/pulse-smoke-test.yaml
argo list -n pulse-dev
argo get -n pulse-dev @latest
argo logs -n pulse-dev @latest --follow
```

Controller install used in this lab (after the minimal manifest was removed):

```bash
kubectl -n argo delete configmap workflow-controller-configmap --ignore-not-found
kubectl apply --server-side --force-conflicts -n argo \
  -f https://github.com/argoproj/argo-workflows/releases/latest/download/install.yaml
```

## Cheat sheet

Cluster and app:

```bash
kubectl get ns pulse-dev --show-labels
kubectl -n pulse-dev get deploy,rollout,svc,po
kubectl -n pulse-dev get configmap pulse-env-config -o yaml

kubectl -n pulse-dev port-forward svc/pulse-api 3000:3000
curl -s localhost:3000/health
curl -s localhost:3000/count
curl -s -X POST localhost:3000/hit
```

Hit `/health` several times during a canary. With 4 ready pods and no mesh, roughly one response in four shows the canary `version`.

Argo CD:

```bash
kubectl port-forward svc/argocd-server -n argocd 8443:443
kubectl -n argocd get app pulse-api-local-dev -o wide

kubectl -n argocd patch app pulse-api-local-dev --type merge -p \
  '{"metadata":{"annotations":{"argocd.argoproj.io/refresh":"hard"}},"operation":{"initiatedBy":{"username":"admin"},"sync":{}}}'
```

Rollout:

```bash
kubectl argo rollouts get rollout pulse-api -n pulse-dev --watch
kubectl argo rollouts promote pulse-api -n pulse-dev
kubectl argo rollouts abort pulse-api -n pulse-dev
```

Workflow:

```bash
argo submit -n pulse-dev workflows/pulse-smoke-test.yaml
argo logs -n pulse-dev @latest --follow
argo get -n pulse-dev @latest
```

Full GitOps rollback (this is what survives `selfHeal`):

```bash
git revert HEAD          # the commit that moved tag / APP_VERSION
git push
kubectl -n argocd patch app pulse-api-local-dev --type merge -p \
  '{"metadata":{"annotations":{"argocd.argoproj.io/refresh":"hard"}},"operation":{"initiatedBy":{"username":"admin"},"sync":{}}}'
kubectl argo rollouts get rollout pulse-api -n pulse-dev
```

Render before you push, when you want to see YAML without touching the cluster:

```bash
helm template pulse-api charts/pulse-api \
  -f gitops/envs/local-dev/pulse-api/values.yaml
```

## Troubleshooting and lessons learned

**`address already in use` on port 8080.** The first Argo CD port-forward was `kubectl port-forward svc/argocd-server -n argocd 8080:443`. Something on the Mac already held 8080. Find it with `lsof -i :8080`. The forward that worked is `8443:443`. kubectl then prints `Forwarding from 127.0.0.1:8443 -> 8080` because the Pod container listens on 8080 and the Service port 443 targets it. Open `https://localhost:8443`.

**`metadata.annotations: Too long` on CRDs.** Client-side `kubectl apply` stores the whole last-applied object in an annotation. Argo CRDs exceed the annotation size limit. Apply the Workflows install with `kubectl apply --server-side --force-conflicts` so Kubernetes SSA stores field ownership instead of that annotation. The same flag is what reinstalled the controller in this lab.

**Canary weight needs 4 replicas.** `setWeight: 25` with `replicaCount: 1` does not give "one v2 pod next to three v1 pods". Set `replicaCount: 4` in `gitops/envs/local-dev/pulse-api/values.yaml` (the file Argo CD uses) before expecting a visible 25% step.

**`selfHeal: true` undoes `argo rollouts abort`.** Abort is a live change. The Application's automated policy treats it as drift and syncs Git again, which restarts the canary. Permanent rollback is a `git revert` of the values change, a push, and a refresh. Abort is for stopping traffic to the new pods while you prepare that revert.

**`artifact driver test not found`.** `quick-start-minimal.yaml` configures the workflow controller with an artifact driver named `test` that the real binary does not include. Delete `workflow-controller-configmap` in namespace `argo` and install the official `install.yaml` (server-side, as above) so the controller gets a normal config. Then give `pulse-dev:default` a Role and RoleBinding for `workflowtaskresults`. That RBAC is cluster state, not a file in this repo. After both fixes, `argo submit -n pulse-dev workflows/pulse-smoke-test.yaml` can create pods and record step results.
