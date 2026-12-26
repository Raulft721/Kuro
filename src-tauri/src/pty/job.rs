//! Que ninguna shell sobreviva a Kuro, aunque muera de golpe. Al cerrar la pseudoconsola las shells
//! terminan solas, pero una que justo se esté conectando a ella no se entera y se quedaría viva.

use std::os::windows::io::RawHandle;
use std::sync::OnceLock;

use windows::core::PCWSTR;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK,
};

/// Windows termina lo que haya en el trabajo al cerrarse su único handle, que es este: cuando
/// acaba Kuro. Los programas que abra la shell quedan fuera (`code .` sigue vivo, como siempre).
fn create() -> windows::core::Result<HANDLE> {
    unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null())?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
        let size = std::mem::size_of_val(&info) as u32;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as _, size)?;
        Ok(job)
    }
}

/// Ata la shell a la vida de Kuro. Si fallara, queda como sin esto: se cierra con su consola.
pub fn tie(process: RawHandle) {
    static JOB: OnceLock<Option<usize>> = OnceLock::new();
    if let Some(job) = JOB.get_or_init(|| create().ok().map(|h| h.0 as usize)) {
        let _ = unsafe { AssignProcessToJobObject(HANDLE(*job as _), HANDLE(process)) };
    }
}
