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

        # The package contains the compiled workflow catalogue and its Pi extension.
        packageSource = pkgs.lib.fileset.toSource {
          root = ./.;
          fileset = pkgs.lib.fileset.unions [
            ./agentic.cabal
            ./cabal.project
            ./dsl/src
            ./engine
            ./workflow
            ./test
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
            mkdir -p "$out/ext-pi"
            cp -R ext-pi/package.json ext-pi/src "$out/ext-pi/"
            runHook postInstall
          '';
          passthru.extensionPath = "ext-pi/src/index.ts";
          meta.mainProgram = "agent-cat";
        };
      in {
        packages.agent-cat = agent-cat;
        packages.default = agent-cat;

        # Building this dependency exercises both Cabal commands in the package.
        checks.package = pkgs.runCommand "agent-cat-package-check" { } ''
          test -x ${agent-cat}/bin/agent-cat
          ${agent-cat}/bin/agent-cat list > "$TMPDIR/catalogue.json"
          test -s "$TMPDIR/catalogue.json"
          ${pkgs.jq}/bin/jq -e '
            type == "array" and length > 0 and
            all(.[]; (.name | type == "string") and
              (.summary | type == "string") and (.argument | type == "string"))
          ' "$TMPDIR/catalogue.json" > /dev/null
          test -s ${agent-cat}/${agent-cat.extensionPath}
          cmp ${./ext-pi/package.json} ${agent-cat}/ext-pi/package.json
          diff -r ${./ext-pi/src} ${agent-cat}/ext-pi/src
          ${pkgs.jq}/bin/jq -e '.pi.extensions == ["./src/index.ts"]' \
            ${agent-cat}/ext-pi/package.json > /dev/null
          touch "$out"
        '';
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
