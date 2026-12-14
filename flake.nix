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

        ghc = pkgs.haskellPackages.ghcWithPackages (p: [ p.aeson p.string-interpolate ]);

        # The installed Pi extension resolves the engine from this package.
        packageSource = pkgs.lib.fileset.toSource {
          root = ./.;
          fileset = pkgs.lib.fileset.unions [
            ./agentic.cabal
            ./cabal.project
            ./dsl/src
            ./engine
            ./workflow
            ./ext-pi/package.json
            ./ext-pi/src
          ];
        };

        agent-cat = pkgs.stdenv.mkDerivation {
          pname = "agent-cat";
          version = "0.2.0.0";
          src = packageSource;
          nativeBuildInputs = [ ghc pkgs.cabal-install ];
          LANG = "C.UTF-8";
          dontConfigure = true;
          # Pi may run in any directory. Pin the interpreter and the complete
          # set of translation resources beside the matching engine.
          postPatch = ''
            substituteInPlace workflow/Translate.hs \
              --replace-fail '"python3"' '"${pkgs.python3}/bin/python3"' \
              --replace-fail '"workflow/translation/stage.py"' "\"$out/libexec/translation/stage.py\""
          '';
          buildPhase = ''
            runHook preBuild
            export HOME="$TMPDIR/home"
            mkdir -p "$HOME"
            # Cabal bootstraps its default repository when its config is missing,
            # even with --offline.
            export CABAL_CONFIG="$TMPDIR/cabal-config"
            printf 'active-repositories: :none\n' > "$CABAL_CONFIG"
            cabal --store-dir="$TMPDIR/cabal-store" --active-repositories=:none \
              build --offline --builddir="$TMPDIR/dist" -j"$NIX_BUILD_CORES" exe:agent-cat
            runHook postBuild
          '';
          installPhase = ''
            runHook preInstall
            install -D -m 0755 "$(cabal --store-dir="$TMPDIR/cabal-store" --active-repositories=:none \
              list-bin --offline --builddir="$TMPDIR/dist" exe:agent-cat)" "$out/bin/agent-cat"
            mkdir -p "$out/ext-pi" "$out/libexec"
            cp -R workflow/translation "$out/libexec/"
            cp -R ext-pi/package.json ext-pi/src "$out/ext-pi/"
            runHook postInstall
          '';
          passthru.extensionPath = "ext-pi/src/index.ts";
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
            pkgs.python3
          ];
        };
      });
}
