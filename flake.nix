{
  description = "agent-cat — typed workflows for the Pi coding agent";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachSystem [ "aarch64-darwin" "aarch64-linux" "x86_64-linux" ] (system:
      let
        pkgs = import nixpkgs { inherit system; };

        ghc = pkgs.haskellPackages.ghcWithPackages (p: [ p.aeson ]);

        # The engine reads only these files, so a commit to the documentation
        # or to the Lean model keeps the derivation unchanged.
        engineSource = pkgs.lib.fileset.toSource {
          root = ./.;
          fileset = pkgs.lib.fileset.unions [
            ./agentic.cabal
            ./cabal.project
            ./dsl/src
            ./engine
            ./workflow
            ./test
          ];
        };

        agent-cat = pkgs.stdenv.mkDerivation {
          pname = "agent-cat";
          version = "0.2.0.0";
          src = engineSource;
          nativeBuildInputs = [ ghc pkgs.cabal-install ];
          LANG = "C.UTF-8";
          dontConfigure = true;
          buildPhase = ''
            runHook preBuild
            export HOME="$TMPDIR/home"
            mkdir -p "$HOME"
            cabal --store-dir="$TMPDIR/cabal-store" --active-repositories=:none \
              build --offline --builddir="$TMPDIR/dist" -j"$NIX_BUILD_CORES" exe:agent-cat
            runHook postBuild
          '';
          installPhase = ''
            runHook preInstall
            install -D -m 0755 "$(cabal --store-dir="$TMPDIR/cabal-store" --active-repositories=:none \
              list-bin --offline --builddir="$TMPDIR/dist" exe:agent-cat)" "$out/bin/agent-cat"
            runHook postInstall
          '';
          meta.mainProgram = "agent-cat";
        };
      in {
        packages.agent-cat = agent-cat;
        packages.default = agent-cat;

        devShells.default = pkgs.mkShell {
          buildInputs = [
            ghc
            pkgs.cabal-install
            pkgs.lean4
            pkgs.nodejs
            pkgs.typescript
            pkgs.texinfo
            pkgs.python3
          ];
        };
      });
}
