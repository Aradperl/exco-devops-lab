include "root" {
  path = find_in_parent_folders("root.hcl")
}

terraform {
  source = "../../modules/pulse-env"
}

inputs = {
  namespace_name    = "pulse-dev"
  environment       = "local-dev"
  default_log_level = "debug"
}
