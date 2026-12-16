terraform {
  required_providers {
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "~> 2.30"
    }
  }
}

resource "kubernetes_namespace" "this" {
  metadata {
    name = var.namespace_name
    labels = {
      environment  = var.environment
      "managed-by" = "terraform"
    }
  }
}

resource "kubernetes_config_map" "pulse_env" {
  metadata {
    name      = "pulse-env-config"
    namespace = kubernetes_namespace.this.metadata[0].name
  }

  data = {
    ENVIRONMENT = var.environment
    LOG_LEVEL   = var.default_log_level
  }
}
