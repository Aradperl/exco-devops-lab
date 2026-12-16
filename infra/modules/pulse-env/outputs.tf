output "namespace" {
  value = kubernetes_namespace.this.metadata[0].name
}

output "config_map_name" {
  value = kubernetes_config_map.pulse_env.metadata[0].name
}
