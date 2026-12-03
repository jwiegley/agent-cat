{
  description = "agent-cat — a denotational design for agentic workflows, formalized in Lean 4";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs { inherit system; };
      in {
        devShells.default = pkgs.mkShell {
          # Match lean-toolchain and the pinned Mathlib release. On a cold
          # checkout, `lake exe cache get` fetches Mathlib's compiled objects.
          buildInputs = [ pkgs.lean4 ];
        };
      });
}
