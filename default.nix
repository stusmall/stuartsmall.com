let
  rust_overlay = import (
    builtins.fetchGit {
      name = "rust-overlay-dec-04-2026";
      url = "https://github.com/oxalica/rust-overlay/";
      ref = "refs/heads/master";
      rev = "1928353e39033deab9c4e158c48ece41258878ce";
    }
  );
  pkgs = import (builtins.fetchGit {
    name = "nixpkgs-dec-04-2026";
    url = "https://github.com/nixos/nixpkgs/";
    ref = "refs/heads/nixos-26.11";
    rev = "dd3cfcafd3168dacca0c76edcb40f60247041ade";
  }) { overlays = [ rust_overlay ]; };
  rust_toolchain = pkgs.rust-bin.fromRustupToolchainFile ./build-md/rust-toolchain.toml;
in
pkgs.mkShell {
  buildInputs = [
    rust_toolchain
    pkgs.libwebp
    pkgs.nodejs
    pkgs.zola
  ];
}
