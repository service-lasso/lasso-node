"""Unmodified Core parser + offline cache fixture, never cold network acquisition."""
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import tarfile
import tempfile

CORE = '3f0a21ff2256f88c534081d102c259e1cf5163ef'
PROBE = r'''
#[cfg(test)]
mod node15_variant_probe {
    use super::*;
    use serde_json::json;
    use std::{process::{Command,Stdio},time::{Duration,Instant},thread};
    fn run(program:&Path,args:&[&str],cwd:&Path)->Vec<u8>{
        let mut child=Command::new(program).args(args).current_dir(cwd).env_clear()
            .env("PATH","").env("HOME",cwd).env("NPM_CONFIG_CACHE",cwd.join("npm-cache"))
            .env("NPM_CONFIG_USERCONFIG",cwd.join("npmrc")).env("NPM_CONFIG_GLOBALCONFIG",cwd.join("global-npmrc"))
            .env("COREPACK_HOME",cwd.join("corepack-cache")).env("COREPACK_ENABLE_NETWORK","0")
            .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let end=Instant::now()+Duration::from_secs(10);
        while child.try_wait().unwrap().is_none(){if Instant::now()>=end{child.kill().unwrap();child.wait().unwrap();panic!("probe deadline");}thread::sleep(Duration::from_millis(10));}
        let output=child.wait_with_output().unwrap();assert!(output.status.success());assert!(output.stdout.len()<=65536&&output.stderr.len()<=65536);output.stdout
    }
    #[test]
    fn unmodified_parser_and_offline_cache(){
        let bytes=fs::read(std::env::var("NODE15_VARIANT").unwrap()).unwrap();
        let normal=fs::read(std::env::var("NODE15_NORMAL").unwrap()).unwrap();
        let pin=std::env::var("NODE15_PIN").unwrap();assert_eq!(digest(&bytes),pin);
        let temp=tempfile::Builder::new().prefix("node15 native probe ").tempdir().unwrap();
        let cache=temp.path().join("cache");fs::create_dir(&cache).unwrap();
        let manifest=json!({"id":"@node","version":"v24.15.0","artifact":{"kind":"archive","source":{"type":"github-release","repo":"service-lasso/lasso-node","tag":"unpublished-node15-fixture"},"platforms":{"linux":{"assetName":"lasso-node-v24.15.0-linux-rust.tar.gz","archiveType":"tar.gz","command":"./bin/node","args":["--version"],"sha256":pin}}}});
        let selection=resolve(&manifest,&Host::current()).unwrap();
        let entry=cache.join(digest(&serde_json::to_vec(&selection).unwrap()));let payload=entry.join("payload");fs::create_dir_all(&payload).unwrap();
        extract(&bytes,"tar.gz",&payload).unwrap();
        let metadata:Value=serde_json::from_slice(&fs::read(payload.join("SERVICE-LASSO-PACKAGE.json")).unwrap()).unwrap();assert_eq!(metadata["artifactVariant"],"rust-link-free-v1");assert_eq!(metadata["linkFree"],true);
        let files=inventory(&payload).unwrap();let command=payload.join("bin/node");
        let project=temp.path().join("project with spaces");fs::create_dir(&project).unwrap();fs::write(project.join("package.json"),b"{\"name\":\"node15-proof\",\"version\":\"1.0.0\"}").unwrap();
        assert_eq!(run(&command,&["--version"],&project),b"v24.15.0\n");
        for (wrapper,package) in [("npm","npm"),("npx","npm"),("corepack","corepack")]{
            let expected:Value=serde_json::from_slice(&fs::read(payload.join(format!("lib/node_modules/{package}/package.json"))).unwrap()).unwrap();
            let output=run(&payload.join(format!("bin/{wrapper}")),&["--version"],&project);assert_eq!(String::from_utf8(output).unwrap().trim(),expected["version"].as_str().unwrap());
        }
        let prefix=run(&payload.join("bin/npm"),&["prefix"],&project);assert_eq!(String::from_utf8(prefix).unwrap().trim(),project.to_str().unwrap());
        let receipt=Receipt{selection:selection.clone(),sha256:pin,size:bytes.len() as u64,root:payload.clone(),command:command.clone(),args:selection.args.clone(),reused:false,files};
        fs::write(entry.join("receipt.json"),serde_json::to_vec(&receipt).unwrap()).unwrap();
        let installer=Installer::new(&cache).unwrap();let warm=installer.acquire(&selection,true,true).unwrap();assert!(warm.reused);assert_eq!(warm.command,command);assert_eq!(run(&warm.command,&["--version"],&project),b"v24.15.0\n");
        fs::write(payload.join("SERVICE-LASSO-PACKAGE.json"),b"changed").unwrap();assert!(installer.acquire(&selection,true,true).is_err());
        let refused=temp.path().join("normal");fs::create_dir(&refused).unwrap();assert_eq!(extract(&normal,"tar.gz",&refused).unwrap_err().to_string(),"unsupported tar member type");
        println!("NODE15_NATIVE_PROBE:{}",json!({"ok":true,"coldArchiveParser":true,"warmOfflineCacheFixture":true,"coldNetworkAcquisition":false,"nodeProbes":2,"wrapperVersionProbes":3,"npmCwdPreserved":true,"emptyPath":true,"tamperRefused":true,"normalLinksRefused":true,"publication":false}));
    }
}
'''


def run(core, pins_path, target):
    assert platform.system() == 'Linux' and platform.machine() == 'x86_64'
    pins = json.loads(pins_path.read_bytes())
    assert pins['scope'] == 'linux-x64-node24-rust-variant' and pins['publication'] is False
    for role in ('normal', 'variant'):
        path = Path(pins[role]['path'])
        assert path.is_file() and not path.is_symlink() and 0 < path.stat().st_size <= 512*1024*1024
        assert hashlib.sha256(path.read_bytes()).hexdigest() == pins[role]['sha256']
    raw = subprocess.check_output(['git', '-C', core, 'archive', CORE, 'rust/catalog', 'src/runtime/operator/remote-service-registration.ts'])
    assert len(raw) <= 16*1024*1024
    with tempfile.TemporaryDirectory(prefix='node15-core-source-') as folder:
        root = Path(folder)
        with tarfile.open(fileobj=io.BytesIO(raw)) as source:
            source.extractall(root, filter='data')
        lib = root/'rust/catalog/src/lib.rs'
        original = lib.read_bytes()
        source_sha = hashlib.sha256(original).hexdigest()
        lib.write_bytes(original + PROBE.encode())
        env = dict(os.environ, CARGO_TARGET_DIR=str(target), CARGO_INCREMENTAL='0',
                   CARGO_PROFILE_TEST_DEBUG='0', CARGO_PROFILE_DEV_DEBUG='0',
                   NODE15_VARIANT=pins['variant']['path'], NODE15_NORMAL=pins['normal']['path'],
                   NODE15_PIN=pins['variant']['sha256'])
        log = pins_path.parent/'native-core.log'
        with log.open('wb') as output:
            subprocess.run(['cargo','test','--locked','--manifest-path',root/'rust/catalog/Cargo.toml',
                            '--lib','node15_variant_probe::unmodified_parser_and_offline_cache',
                            '--','--exact','--nocapture'],env=env,stdout=output,stderr=subprocess.STDOUT,
                           check=True,timeout=300)
        marker = 'NODE15_NATIVE_PROBE:'
        rows = [line[len(marker):] for line in log.read_text().splitlines() if line.startswith(marker)]
        assert len(rows) == 1
        result = json.loads(rows[0])
        assert result['ok'] is True and result['coldNetworkAcquisition'] is False
        assert lib.read_bytes() == original + PROBE.encode()
    for role in ('normal', 'variant'):
        assert hashlib.sha256(Path(pins[role]['path']).read_bytes()).hexdigest() == pins[role]['sha256']
    result.update(coreRevision=CORE, unmodifiedCatalogSourceSha256=source_sha,
                  archiveSha256=pins['variant']['sha256'], qualified=False)
    receipt = pins_path.parent/'native-core.json'
    receipt.write_text(json.dumps(result,indent=2)+'\n')
    return result


if __name__ == '__main__':
    assert len(sys.argv) == 4
    print(json.dumps(run(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(),
                         Path(sys.argv[3]).resolve())))
